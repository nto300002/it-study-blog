import { Hono } from "hono";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type {
  AdminPostDetail,
  AdminStats,
  MfaStatus,
  PasskeyItem,
  PostAssetItem,
  PostPageItem,
  SessionInfo,
} from "../../shared/types";
import {
  type AppVariables,
  checkLoginRateLimit,
  clearSessionCookie,
  createSession,
  getAllowedUsernames,
  getAuthSession,
  isWhitelistedUsername,
  recordFailedLogin,
  requireAdminApi,
  resetFailedLogin,
} from "../lib/auth";
import { detectImageMime, generateSecureToken, hashPassword, isPdfMagicBytes, sha256Hex, verifyPassword } from "../lib/crypto";
import {
  buildOtpAuthUri,
  consumeRecoveryCode,
  generateRecoveryCodes,
  generateTotpSecret,
  verifyTotpCode,
} from "../lib/totp";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  consumeWebAuthnChallenge,
  resolveAllowedWebAuthnOrigin,
  storeWebAuthnChallenge,
} from "../lib/webauthn";
import { getPublicSettings, getTagsByPostIds, queryPosts, syncPostTags } from "../lib/posts";

const MAX_PDF_BYTES = 50 * 1024 * 1024; // 50MB
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB

async function safeJson<T extends Record<string, unknown>>(req: { json: <R>() => Promise<R> }): Promise<Partial<T>> {
  try {
    return (await req.json<Partial<T>>()) ?? {};
  } catch {
    return {};
  }
}

export const adminRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

// --- Public-accessible Auth Endpoints ---

adminRoutes.post("/auth/login", async (c) => {
  const body = await safeJson<{ username: string; password: string }>(c.req);
  const username = (body.username ?? "").trim();
  const password = body.password ?? "";

  if (!username || !password) {
    return c.json({ error: "ユーザー名とパスワードを入力してください" }, 400);
  }

  // Strict account whitelist check
  if (!isWhitelistedUsername(c.env, username)) {
    return c.json({ error: "このアカウントはログイン許可リスト（ホワイトリスト）に登録されていません" }, 403);
  }

  const rate = await checkLoginRateLimit(c, username);
  if (!rate.allowed) {
    return c.json(
      {
        error: `ログイン試行回数が上限に達しました。約${Math.ceil((rate.retryAfterSeconds ?? 60) / 60)}分後に再試行してください。`,
      },
      429
    );
  }

  const user = await c.env.DB.prepare(
    `SELECT id, username, password_hash, totp_enabled, totp_secret FROM users WHERE username = ? LIMIT 1`
  )
    .bind(username)
    .first<{
      id: string;
      username: string;
      password_hash: string;
      totp_enabled: number;
      totp_secret: string | null;
    }>();

  const valid = user ? await verifyPassword(password, user.password_hash) : false;
  if (!user || !valid) {
    await recordFailedLogin(c, rate.ipHash, username);
    return c.json({ error: "ユーザー名またはパスワードが正しくありません" }, 401);
  }

  // If MFA is enabled, issue a short-lived challenge token instead of a session cookie
  if (user.totp_enabled === 1 && user.totp_secret) {
    const rawMfaToken = generateSecureToken(32);
    const tokenHash = await sha256Hex(rawMfaToken);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000)
      .toISOString()
      .replace("T", " ")
      .slice(0, 19);

    await c.env.DB.prepare(
      `INSERT INTO mfa_challenges (id, user_id, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, datetime('now'))`
    )
      .bind(crypto.randomUUID(), user.id, tokenHash, expiresAt)
      .run();

    c.executionCtx.waitUntil(
      c.env.DB.prepare(`DELETE FROM mfa_challenges WHERE expires_at <= datetime('now')`).run()
    );

    return c.json({
      authenticated: false,
      mfa_required: true,
      mfa_token: rawMfaToken,
    });
  }

  await resetFailedLogin(c, rate.ipHash, username);
  await createSession(c, user.id);

  return c.json({
    authenticated: true,
    user: { id: user.id, username: user.username },
  });
});

adminRoutes.post("/auth/mfa/verify", async (c) => {
  const body = await safeJson<{ mfa_token: string; code: string }>(c.req);
  const mfaToken = (body.mfa_token ?? "").trim();
  const code = (body.code ?? "").trim();

  if (!mfaToken || !code) {
    return c.json({ error: "認証コードを入力してください" }, 400);
  }

  const tokenHash = await sha256Hex(mfaToken);
  const challenge = await c.env.DB.prepare(
    `SELECT mc.id AS challenge_id, u.id AS user_id, u.username, u.totp_secret, u.recovery_codes_json
     FROM mfa_challenges mc
     INNER JOIN users u ON u.id = mc.user_id
     WHERE mc.token_hash = ? AND mc.expires_at > datetime('now')
     LIMIT 1`
  )
    .bind(tokenHash)
    .first<{
      challenge_id: string;
      user_id: string;
      username: string;
      totp_secret: string | null;
      recovery_codes_json: string | null;
    }>();

  if (!challenge || !challenge.totp_secret) {
    return c.json({ error: "MFAセッションの有効期限が切れました。最初からログインし直してください。" }, 401);
  }

  if (!isWhitelistedUsername(c.env, challenge.username)) {
    return c.json({ error: "このアカウントはホワイトリストに登録されていません" }, 403);
  }

  const rate = await checkLoginRateLimit(c, challenge.username);
  if (!rate.allowed) {
    return c.json(
      {
        error: `試行回数が上限に達しました。約${Math.ceil((rate.retryAfterSeconds ?? 60) / 60)}分後に再試行してください。`,
      },
      429
    );
  }

  let verified = await verifyTotpCode(challenge.totp_secret, code);
  if (!verified) {
    const recovery = await consumeRecoveryCode(challenge.recovery_codes_json, code);
    if (recovery.matched) {
      verified = true;
      await c.env.DB.prepare(
        `UPDATE users SET recovery_codes_json = ?, updated_at = datetime('now') WHERE id = ?`
      )
        .bind(recovery.remainingJson, challenge.user_id)
        .run();
    }
  }

  if (!verified) {
    await recordFailedLogin(c, rate.ipHash, challenge.username);
    return c.json({ error: "認証コード（またはリカバリーコード）が正しくありません" }, 401);
  }

  await c.env.DB.prepare(`DELETE FROM mfa_challenges WHERE id = ?`).bind(challenge.challenge_id).run();
  await resetFailedLogin(c, rate.ipHash, challenge.username);
  await createSession(c, challenge.user_id);

  return c.json({
    authenticated: true,
    user: { id: challenge.user_id, username: challenge.username },
  });
});

adminRoutes.post("/auth/logout", async (c) => {
  await clearSessionCookie(c);
  return c.json({ ok: true });
});

adminRoutes.get("/auth/me", async (c) => {
  const auth = await getAuthSession(c);
  if (!auth) {
    return c.json({ authenticated: false });
  }
  return c.json({
    authenticated: true,
    user: { id: auth.userId, username: auth.username },
  });
});

// --- Public-accessible Passkey Authentication Endpoints (Whitelist + Rate Limit + ALLOWED_ORIGINS) ---

adminRoutes.post("/auth/passkey/options", async (c) => {
  const originInfo = resolveAllowedWebAuthnOrigin(c);
  if (!originInfo) {
    return c.json({ error: "Forbidden: 許可されていないオリジンからのパスキー要求です" }, 403);
  }

  const rate = await checkLoginRateLimit(c, "__passkey__");
  if (!rate.allowed) {
    return c.json(
      {
        error: `認証試行回数が上限に達しました。約${Math.ceil((rate.retryAfterSeconds ?? 60) / 60)}分後に再試行してください。`,
      },
      429
    );
  }

  const options = await generateAuthenticationOptions({
    rpID: originInfo.expectedRPID,
    userVerification: "required",
  });

  const challengeId = await storeWebAuthnChallenge(c, null, options.challenge, "authentication");
  return c.json({ challenge_id: challengeId, options });
});

adminRoutes.post("/auth/passkey/verify", async (c) => {
  const originInfo = resolveAllowedWebAuthnOrigin(c);
  if (!originInfo) {
    return c.json({ error: "Forbidden: 許可されていないオリジンからのパスキー検証です" }, 403);
  }

  const rate = await checkLoginRateLimit(c, "__passkey__");
  if (!rate.allowed) {
    return c.json(
      {
        error: `認証試行回数が上限に達しました。約${Math.ceil((rate.retryAfterSeconds ?? 60) / 60)}分後に再試行してください。`,
      },
      429
    );
  }

  const body = await safeJson<{ challenge_id: string; response: AuthenticationResponseJSON }>(c.req);
  const challengeId = (body.challenge_id ?? "").trim();
  const response = body.response;

  if (!challengeId || !response?.id) {
    return c.json({ error: "パスキー認証データが不正です" }, 400);
  }

  // Atomic one-time challenge consumption
  const consumed = await consumeWebAuthnChallenge(c.env.DB, challengeId, "authentication");
  if (!consumed) {
    await recordFailedLogin(c, rate.ipHash, "__passkey__");
    return c.json({ error: "認証チャレンジの有効期限が切れました。もう一度お試しください。" }, 401);
  }

  const passkeyRow = await c.env.DB.prepare(
    `SELECT pk.id, pk.user_id, pk.credential_id, pk.public_key, pk.counter, pk.transports_json, u.username
     FROM passkeys pk
     INNER JOIN users u ON u.id = pk.user_id
     WHERE pk.credential_id = ?
     LIMIT 1`
  )
    .bind(response.id)
    .first<{
      id: string;
      user_id: string;
      credential_id: string;
      public_key: string;
      counter: number;
      transports_json: string | null;
      username: string;
    }>();

  if (!passkeyRow) {
    await recordFailedLogin(c, rate.ipHash, "__passkey__");
    return c.json({ error: "登録されていないパスキーです" }, 401);
  }

  if (!isWhitelistedUsername(c.env, passkeyRow.username)) {
    return c.json({ error: "このアカウントはホワイトリストに登録されていません" }, 403);
  }

  let transports: AuthenticatorTransport[] | undefined;
  try {
    const parsed = passkeyRow.transports_json ? JSON.parse(passkeyRow.transports_json) : null;
    if (Array.isArray(parsed)) transports = parsed as AuthenticatorTransport[];
  } catch {
    transports = undefined;
  }

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: consumed.challenge,
      expectedOrigin: originInfo.expectedOrigin,
      expectedRPID: originInfo.expectedRPID,
      requireUserVerification: true,
      credential: {
        id: passkeyRow.credential_id,
        publicKey: base64UrlToBytes(passkeyRow.public_key),
        counter: passkeyRow.counter,
        transports,
      },
    });
  } catch {
    await recordFailedLogin(c, rate.ipHash, "__passkey__");
    return c.json({ error: "パスキー署名の検証に失敗しました" }, 401);
  }

  if (!verification.verified) {
    await recordFailedLogin(c, rate.ipHash, "__passkey__");
    return c.json({ error: "パスキー認証に失敗しました" }, 401);
  }

  const { newCounter, credentialBackedUp } = verification.authenticationInfo;
  await c.env.DB.prepare(
    `UPDATE passkeys
     SET counter = ?, backed_up = ?, last_used_at = datetime('now')
     WHERE id = ?`
  )
    .bind(newCounter, credentialBackedUp ? 1 : 0, passkeyRow.id)
    .run();

  await resetFailedLogin(c, rate.ipHash, "__passkey__");
  await createSession(c, passkeyRow.user_id);

  return c.json({
    authenticated: true,
    user: { id: passkeyRow.user_id, username: passkeyRow.username },
  });
});

// --- Protected Admin Endpoints ---

adminRoutes.use("/*", requireAdminApi);

adminRoutes.get("/posts", async (c) => {
  const q = c.req.query("q") || "";
  const tag = c.req.query("tag") || "";
  const data = await queryPosts(c.env.DB, {
    includeDrafts: true,
    q,
    tag,
    page: 1,
    limit: 100,
  });
  return c.json(data);
});

adminRoutes.get("/posts/:id", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare(`SELECT * FROM posts WHERE id = ? LIMIT 1`)
    .bind(id)
    .first<{
      id: string;
      slug: string;
      title: string;
      description: string;
      pdf_r2_key: string | null;
      original_filename: string | null;
      file_size_bytes: number;
      thumbnail_asset_id: string | null;
      total_pages: number;
      status: "draft" | "published";
      published_at: string | null;
      created_at: string;
      updated_at: string;
    }>();

  if (!row) return c.json({ error: "Not found" }, 404);

  const [tagMap, pagesRes, assetsRes] = await Promise.all([
    getTagsByPostIds(c.env.DB, [row.id]),
    c.env.DB.prepare(
      `SELECT id, post_id, page_number, markdown_content, updated_at
       FROM post_pages WHERE post_id = ? ORDER BY page_number ASC`
    )
      .bind(row.id)
      .all<PostPageItem>(),
    c.env.DB.prepare(
      `SELECT id, post_id, kind, mime_type, size_bytes, created_at
       FROM post_assets WHERE post_id = ? ORDER BY created_at DESC`
    )
      .bind(row.id)
      .all<PostAssetItem>(),
  ]);

  const detail: AdminPostDetail = {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    thumbnail_asset_id: row.thumbnail_asset_id,
    total_pages: row.total_pages,
    status: row.status,
    published_at: row.published_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    original_filename: row.original_filename,
    file_size_bytes: row.file_size_bytes,
    has_pdf: Boolean(row.pdf_r2_key),
    tags: tagMap.get(row.id) ?? [],
    documented_pages: pagesRes.results
      .filter((p) => p.markdown_content.trim().length > 0)
      .map((p) => p.page_number),
    pages: pagesRes.results,
    assets: assetsRes.results,
  };

  return c.json(detail);
});

adminRoutes.post("/posts", async (c) => {
  const body = await safeJson<{
    title: string;
    slug: string;
    description: string;
    tags: string[];
    status: "draft" | "published";
  }>(c.req);

  const title = (body.title ?? "").trim();
  if (!title) {
    return c.json({ error: "タイトルは必須です" }, 400);
  }

  const rawSlug = (body.slug ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const slug = rawSlug || `post-${Date.now().toString(36)}`;

  const existing = await c.env.DB.prepare(`SELECT id FROM posts WHERE slug = ? LIMIT 1`)
    .bind(slug)
    .first();
  if (existing) {
    return c.json({ error: `スラッグ '${slug}' は既に使用されています` }, 409);
  }

  const id = crypto.randomUUID();
  const status = body.status === "published" ? "published" : "draft";
  const publishedAt = status === "published" ? new Date().toISOString().replace("T", " ").slice(0, 19) : null;

  await c.env.DB.prepare(
    `INSERT INTO posts (id, slug, title, description, status, published_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
  )
    .bind(id, slug, title, (body.description ?? "").trim(), status, publishedAt)
    .run();

  if (Array.isArray(body.tags)) {
    await syncPostTags(c.env.DB, id, body.tags);
  }

  return c.json({ id, slug }, 201);
});

adminRoutes.patch("/posts/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare(
    `SELECT id, slug, status, published_at FROM posts WHERE id = ? LIMIT 1`
  )
    .bind(id)
    .first<{ id: string; slug: string; status: string; published_at: string | null }>();

  if (!existing) return c.json({ error: "Not found" }, 404);

  const body = await safeJson<{
    title: string;
    slug: string;
    description: string;
    tags: string[];
    status: "draft" | "published";
  }>(c.req);

  const updates: string[] = [];
  const binds: unknown[] = [];

  if (typeof body.title === "string" && body.title.trim()) {
    updates.push("title = ?");
    binds.push(body.title.trim());
  }
  if (typeof body.description === "string") {
    updates.push("description = ?");
    binds.push(body.description.trim());
  }
  if (typeof body.slug === "string" && body.slug.trim()) {
    const cleanSlug = body.slug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (!cleanSlug) return c.json({ error: "スラッグの形式が不正です" }, 400);
    if (cleanSlug !== existing.slug) {
      const dup = await c.env.DB.prepare(`SELECT id FROM posts WHERE slug = ? AND id != ? LIMIT 1`)
        .bind(cleanSlug, id)
        .first();
      if (dup) return c.json({ error: `スラッグ '${cleanSlug}' は既に使用されています` }, 409);
      updates.push("slug = ?");
      binds.push(cleanSlug);
    }
  }
  if (body.status === "draft" || body.status === "published") {
    updates.push("status = ?");
    binds.push(body.status);
    if (body.status === "published" && !existing.published_at) {
      updates.push("published_at = datetime('now')");
    }
  }

  if (updates.length > 0) {
    updates.push("updated_at = datetime('now')");
    await c.env.DB.prepare(`UPDATE posts SET ${updates.join(", ")} WHERE id = ?`)
      .bind(...binds, id)
      .run();
  }

  if (Array.isArray(body.tags)) {
    await syncPostTags(c.env.DB, id, body.tags);
  }

  return c.json({ ok: true });
});

adminRoutes.delete("/posts/:id", async (c) => {
  const id = c.req.param("id");
  const post = await c.env.DB.prepare(`SELECT id, pdf_r2_key FROM posts WHERE id = ? LIMIT 1`)
    .bind(id)
    .first<{ id: string; pdf_r2_key: string | null }>();

  if (!post) return c.json({ error: "Not found" }, 404);

  const assets = await c.env.DB.prepare(`SELECT r2_key FROM post_assets WHERE post_id = ?`)
    .bind(id)
    .all<{ r2_key: string }>();

  const keysToDelete: string[] = [];
  if (post.pdf_r2_key) keysToDelete.push(post.pdf_r2_key);
  for (const a of assets.results) {
    keysToDelete.push(a.r2_key);
  }

  await c.env.DB.prepare(`DELETE FROM posts WHERE id = ?`).bind(id).run();

  if (keysToDelete.length > 0) {
    await Promise.all(keysToDelete.map((k) => c.env.BUCKET.delete(k).catch(() => {})));
  }

  return c.json({ ok: true, deleted_r2_objects: keysToDelete.length });
});

adminRoutes.put("/posts/:id/file", async (c) => {
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare(
    `SELECT id, pdf_r2_key, thumbnail_asset_id FROM posts WHERE id = ? LIMIT 1`
  )
    .bind(id)
    .first<{ id: string; pdf_r2_key: string | null; thumbnail_asset_id: string | null }>();

  if (!existing) return c.json({ error: "Not found" }, 404);

  const formData = await c.req.formData();
  const pdfFile = formData.get("file");
  if (!(pdfFile instanceof File)) {
    return c.json({ error: "PDFファイルが必要です" }, 400);
  }
  if (pdfFile.size === 0 || pdfFile.size > MAX_PDF_BYTES) {
    return c.json({ error: "PDFファイルサイズは 50MB 以下にしてください" }, 400);
  }

  // Validate PDF magic bytes without buffering entire file
  const headSlice = new Uint8Array(await pdfFile.slice(0, 8).arrayBuffer());
  if (!isPdfMagicBytes(headSlice)) {
    return c.json({ error: "有効なPDFファイルではありません（マジックバイト検証エラー）" }, 400);
  }

  const totalPagesRaw = Number.parseInt(String(formData.get("total_pages") || "1"), 10);
  const totalPages = Number.isInteger(totalPagesRaw) && totalPagesRaw >= 1 ? totalPagesRaw : 1;

  const pdfR2Key = `posts/${id}/doc-${crypto.randomUUID()}.pdf`;
  await c.env.BUCKET.put(pdfR2Key, pdfFile.stream(), {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { originalFilename: pdfFile.name },
  });

  // Optional WebP/PNG thumbnail generated in browser via PDF.js
  let newThumbAssetId = existing.thumbnail_asset_id;
  let oldThumbR2Key: string | null = null;
  const thumbFile = formData.get("thumbnail");

  if (thumbFile instanceof File && thumbFile.size > 0 && thumbFile.size <= 5 * 1024 * 1024) {
    const thumbHead = new Uint8Array(await thumbFile.slice(0, 16).arrayBuffer());
    const detectedMime = detectImageMime(thumbHead);
    if (detectedMime) {
      if (existing.thumbnail_asset_id) {
        const oldThumb = await c.env.DB.prepare(`SELECT r2_key FROM post_assets WHERE id = ?`)
          .bind(existing.thumbnail_asset_id)
          .first<{ r2_key: string }>();
        if (oldThumb) oldThumbR2Key = oldThumb.r2_key;
        await c.env.DB.prepare(`DELETE FROM post_assets WHERE id = ?`)
          .bind(existing.thumbnail_asset_id)
          .run();
      }

      const thumbId = crypto.randomUUID();
      const ext = detectedMime === "image/webp" ? "webp" : detectedMime === "image/png" ? "png" : "jpg";
      const thumbR2Key = `posts/${id}/thumb-${thumbId}.${ext}`;
      await c.env.BUCKET.put(thumbR2Key, thumbFile.stream(), {
        httpMetadata: { contentType: detectedMime },
      });

      await c.env.DB.prepare(
        `INSERT INTO post_assets (id, post_id, kind, r2_key, mime_type, size_bytes, created_at)
         VALUES (?, ?, 'thumbnail', ?, ?, ?, datetime('now'))`
      )
        .bind(thumbId, id, thumbR2Key, detectedMime, thumbFile.size)
        .run();

      newThumbAssetId = thumbId;
    }
  }

  await c.env.DB.prepare(
    `UPDATE posts
     SET pdf_r2_key = ?, original_filename = ?, file_size_bytes = ?, total_pages = ?, thumbnail_asset_id = ?, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(pdfR2Key, pdfFile.name, pdfFile.size, totalPages, newThumbAssetId, id)
    .run();

  // Clean up old PDF and old thumbnail from R2
  if (existing.pdf_r2_key && existing.pdf_r2_key !== pdfR2Key) {
    c.executionCtx.waitUntil(c.env.BUCKET.delete(existing.pdf_r2_key).catch(() => {}));
  }
  if (oldThumbR2Key) {
    c.executionCtx.waitUntil(c.env.BUCKET.delete(oldThumbR2Key).catch(() => {}));
  }

  return c.json({
    ok: true,
    total_pages: totalPages,
    file_size_bytes: pdfFile.size,
    original_filename: pdfFile.name,
    thumbnail_asset_id: newThumbAssetId,
  });
});

adminRoutes.put("/posts/:id/pages/:pageNumber", async (c) => {
  const postId = c.req.param("id");
  const pageNumber = Number.parseInt(c.req.param("pageNumber"), 10);
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    return c.json({ error: "ページ番号が不正です" }, 400);
  }

  const post = await c.env.DB.prepare(`SELECT id FROM posts WHERE id = ? LIMIT 1`)
    .bind(postId)
    .first();
  if (!post) return c.json({ error: "Not found" }, 404);

  const body = await safeJson<{ markdown_content: string }>(c.req);
  const content = typeof body.markdown_content === "string" ? body.markdown_content : "";

  const existing = await c.env.DB.prepare(
    `SELECT id FROM post_pages WHERE post_id = ? AND page_number = ? LIMIT 1`
  )
    .bind(postId, pageNumber)
    .first<{ id: string }>();

  if (existing) {
    await c.env.DB.prepare(
      `UPDATE post_pages SET markdown_content = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(content, existing.id)
      .run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO post_pages (id, post_id, page_number, markdown_content, updated_at)
       VALUES (?, ?, ?, ?, datetime('now'))`
    )
      .bind(crypto.randomUUID(), postId, pageNumber, content)
      .run();
  }

  await c.env.DB.prepare(`UPDATE posts SET updated_at = datetime('now') WHERE id = ?`)
    .bind(postId)
    .run();

  return c.json({ ok: true, page_number: pageNumber });
});

adminRoutes.delete("/posts/:id/pages/:pageNumber", async (c) => {
  const postId = c.req.param("id");
  const pageNumber = Number.parseInt(c.req.param("pageNumber"), 10);
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    return c.json({ error: "ページ番号が不正です" }, 400);
  }

  await c.env.DB.prepare(`DELETE FROM post_pages WHERE post_id = ? AND page_number = ?`)
    .bind(postId, pageNumber)
    .run();

  return c.json({ ok: true });
});

adminRoutes.post("/posts/:id/pages/reorder", async (c) => {
  const postId = c.req.param("id");
  const body = await safeJson<{ from_page: number; to_page: number; mode: "move" | "merge" }>(c.req);

  const fromPage = body.from_page;
  const toPage = body.to_page;
  const mode = body.mode === "merge" ? "merge" : "move";

  if (
    !Number.isInteger(fromPage) ||
    !Number.isInteger(toPage) ||
    !fromPage ||
    !toPage ||
    fromPage < 1 ||
    toPage < 1 ||
    fromPage === toPage
  ) {
    return c.json({ error: "移動元・移動先のページ番号が不正です" }, 400);
  }

  const source = await c.env.DB.prepare(
    `SELECT id, markdown_content FROM post_pages WHERE post_id = ? AND page_number = ? LIMIT 1`
  )
    .bind(postId, fromPage)
    .first<{ id: string; markdown_content: string }>();

  if (!source) {
    return c.json({ error: "移動元のページ解説が見つかりません" }, 404);
  }

  const target = await c.env.DB.prepare(
    `SELECT id, markdown_content FROM post_pages WHERE post_id = ? AND page_number = ? LIMIT 1`
  )
    .bind(postId, toPage)
    .first<{ id: string; markdown_content: string }>();

  if (!target) {
    await c.env.DB.prepare(
      `UPDATE post_pages SET page_number = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(toPage, source.id)
      .run();
  } else if (mode === "merge") {
    const merged = [target.markdown_content.trim(), source.markdown_content.trim()]
      .filter(Boolean)
      .join("\n\n---\n\n");
    await c.env.DB.prepare(
      `UPDATE post_pages SET markdown_content = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(merged, target.id)
      .run();
    await c.env.DB.prepare(`DELETE FROM post_pages WHERE id = ?`).bind(source.id).run();
  } else {
    // Swap contents cleanly
    await c.env.DB.prepare(
      `UPDATE post_pages SET markdown_content = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(source.markdown_content, target.id)
      .run();
    await c.env.DB.prepare(
      `UPDATE post_pages SET markdown_content = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(target.markdown_content, source.id)
      .run();
  }

  return c.json({ ok: true });
});

adminRoutes.post("/assets", async (c) => {
  const formData = await c.req.formData();
  const postId = String(formData.get("post_id") || "").trim();
  const file = formData.get("file");

  if (!postId || !(file instanceof File)) {
    return c.json({ error: "post_id と画像ファイルが必要です" }, 400);
  }
  if (file.size === 0 || file.size > MAX_IMAGE_BYTES) {
    return c.json({ error: "画像サイズは 10MB 以下にしてください" }, 400);
  }

  const post = await c.env.DB.prepare(`SELECT id FROM posts WHERE id = ? LIMIT 1`)
    .bind(postId)
    .first();
  if (!post) return c.json({ error: "対象記事が見つかりません" }, 404);

  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const mime = detectImageMime(head);
  if (!mime) {
    return c.json({ error: "対応している画像形式（PNG / JPEG / WebP / GIF）ではありません" }, 400);
  }

  const assetId = crypto.randomUUID();
  const ext = mime.split("/")[1] || "bin";
  const r2Key = `posts/${postId}/img-${assetId}.${ext}`;

  await c.env.BUCKET.put(r2Key, file.stream(), {
    httpMetadata: { contentType: mime },
  });

  await c.env.DB.prepare(
    `INSERT INTO post_assets (id, post_id, kind, r2_key, mime_type, size_bytes, created_at)
     VALUES (?, ?, 'image', ?, ?, ?, datetime('now'))`
  )
    .bind(assetId, postId, r2Key, mime, file.size)
    .run();

  return c.json(
    {
      id: assetId,
      url: `/api/assets/${assetId}`,
      mime_type: mime,
      size_bytes: file.size,
    },
    201
  );
});

adminRoutes.delete("/assets/:id", async (c) => {
  const id = c.req.param("id");
  const asset = await c.env.DB.prepare(`SELECT id, post_id, kind, r2_key FROM post_assets WHERE id = ? LIMIT 1`)
    .bind(id)
    .first<{ id: string; post_id: string; kind: string; r2_key: string }>();

  if (!asset) return c.json({ error: "Not found" }, 404);

  await c.env.DB.prepare(`DELETE FROM post_assets WHERE id = ?`).bind(id).run();
  if (asset.kind === "thumbnail") {
    await c.env.DB.prepare(`UPDATE posts SET thumbnail_asset_id = NULL WHERE id = ?`)
      .bind(asset.post_id)
      .run();
  }
  await c.env.BUCKET.delete(asset.r2_key).catch(() => {});

  return c.json({ ok: true });
});

// --- Admin Settings & Security ---

adminRoutes.get("/settings", async (c) => {
  const [settings, postStats, pageStats, assetStats] = await Promise.all([
    getPublicSettings(c.env.DB),
    c.env.DB.prepare(
      `SELECT
        SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) AS published_posts,
        SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) AS draft_posts,
        COALESCE(SUM(file_size_bytes), 0) AS pdf_bytes
       FROM posts`
    ).first<{ published_posts: number | null; draft_posts: number | null; pdf_bytes: number | null }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM post_pages WHERE length(trim(markdown_content)) > 0`
    ).first<{ cnt: number }>(),
    c.env.DB.prepare(`SELECT COALESCE(SUM(size_bytes), 0) AS asset_bytes FROM post_assets`).first<{
      asset_bytes: number | null;
    }>(),
  ]);

  const stats: AdminStats = {
    published_posts: postStats?.published_posts ?? 0,
    draft_posts: postStats?.draft_posts ?? 0,
    total_pages_documented: pageStats?.cnt ?? 0,
    total_storage_bytes: (postStats?.pdf_bytes ?? 0) + (assetStats?.asset_bytes ?? 0),
  };

  return c.json({ settings, stats });
});

adminRoutes.put("/settings", async (c) => {
  const body = await safeJson<Record<string, unknown>>(c.req);
  const allowedKeys = [
    "site_title",
    "site_subtitle",
    "author_name",
    "author_bio",
    "github_url",
    "x_url",
    "default_layout",
  ];

  for (const key of allowedKeys) {
    if (typeof body[key] === "string") {
      const value =
        key === "default_layout"
          ? body[key] === "stacked"
            ? "stacked"
            : "split"
          : (body[key] as string).trim();
      await c.env.DB.prepare(
        `INSERT INTO site_settings (key, value, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      )
        .bind(key, value)
        .run();
    }
  }

  return c.json({ ok: true, settings: await getPublicSettings(c.env.DB) });
});

adminRoutes.post("/security/password", async (c) => {
  const auth = c.get("auth")!;
  const body = await safeJson<{ current_password: string; new_password: string }>(c.req);

  const currentPassword = body.current_password ?? "";
  const newPassword = body.new_password ?? "";

  if (newPassword.length < 8) {
    return c.json({ error: "新しいパスワードは8文字以上にしてください" }, 400);
  }

  const user = await c.env.DB.prepare(`SELECT password_hash FROM users WHERE id = ? LIMIT 1`)
    .bind(auth.userId)
    .first<{ password_hash: string }>();

  if (!user || !(await verifyPassword(currentPassword, user.password_hash))) {
    return c.json({ error: "現在のパスワードが正しくありません" }, 401);
  }

  const newHash = await hashPassword(newPassword);
  await c.env.DB.prepare(
    `UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`
  )
    .bind(newHash, auth.userId)
    .run();

  // Revoke all other sessions except current
  await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ? AND id != ?`)
    .bind(auth.userId, auth.sessionId)
    .run();

  return c.json({ ok: true });
});

adminRoutes.get("/security/sessions", async (c) => {
  const auth = c.get("auth")!;
  const { results } = await c.env.DB.prepare(
    `SELECT id, user_agent, expires_at, created_at
     FROM sessions
     WHERE user_id = ? AND expires_at > datetime('now')
     ORDER BY created_at DESC`
  )
    .bind(auth.userId)
    .all<{ id: string; user_agent: string; expires_at: string; created_at: string }>();

  const sessions: SessionInfo[] = results.map((s) => ({
    ...s,
    is_current: s.id === auth.sessionId,
  }));

  return c.json({ sessions });
});

adminRoutes.delete("/security/sessions", async (c) => {
  const auth = c.get("auth")!;
  const sessionId = c.req.query("id");

  if (sessionId) {
    await c.env.DB.prepare(`DELETE FROM sessions WHERE id = ? AND user_id = ?`)
      .bind(sessionId, auth.userId)
      .run();
  } else {
    // Revoke all other sessions
    await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ? AND id != ?`)
      .bind(auth.userId, auth.sessionId)
      .run();
  }

  return c.json({ ok: true });
});

// --- MFA (TOTP) Management ---

adminRoutes.get("/security/mfa", async (c) => {
  const auth = c.get("auth")!;
  const user = await c.env.DB.prepare(
    `SELECT totp_enabled, recovery_codes_json FROM users WHERE id = ? LIMIT 1`
  )
    .bind(auth.userId)
    .first<{ totp_enabled: number; recovery_codes_json: string | null }>();

  let remaining = 0;
  try {
    const parsed = user?.recovery_codes_json ? JSON.parse(user.recovery_codes_json) : [];
    if (Array.isArray(parsed)) remaining = parsed.length;
  } catch {
    remaining = 0;
  }

  const status: MfaStatus = {
    enabled: user?.totp_enabled === 1,
    recovery_codes_remaining: remaining,
    whitelist: getAllowedUsernames(c.env),
  };

  return c.json(status);
});

adminRoutes.post("/security/mfa/setup", async (c) => {
  const auth = c.get("auth")!;
  const secret = generateTotpSecret();
  const settings = await getPublicSettings(c.env.DB);
  const issuer = settings.site_title.slice(0, 40) || "CYBER.DOCS";

  await c.env.DB.prepare(
    `UPDATE users SET totp_pending_secret = ?, updated_at = datetime('now') WHERE id = ?`
  )
    .bind(secret, auth.userId)
    .run();

  return c.json({
    secret,
    otpauth_uri: buildOtpAuthUri(issuer, auth.username, secret),
  });
});

adminRoutes.post("/security/mfa/enable", async (c) => {
  const auth = c.get("auth")!;
  const body = await safeJson<{ code: string }>(c.req);
  const code = (body.code ?? "").trim();

  const user = await c.env.DB.prepare(
    `SELECT totp_pending_secret FROM users WHERE id = ? LIMIT 1`
  )
    .bind(auth.userId)
    .first<{ totp_pending_secret: string | null }>();

  if (!user?.totp_pending_secret) {
    return c.json({ error: "先に MFA セットアップを開始してください" }, 400);
  }

  const valid = await verifyTotpCode(user.totp_pending_secret, code);
  if (!valid) {
    return c.json({ error: "6桁の確認コードが正しくありません" }, 400);
  }

  const recovery = await generateRecoveryCodes(8);

  await c.env.DB.prepare(
    `UPDATE users
     SET totp_secret = ?, totp_pending_secret = NULL, totp_enabled = 1, recovery_codes_json = ?, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(user.totp_pending_secret, JSON.stringify(recovery.hashes), auth.userId)
    .run();

  return c.json({
    ok: true,
    recovery_codes: recovery.plain,
  });
});

adminRoutes.post("/security/mfa/disable", async (c) => {
  const auth = c.get("auth")!;
  const body = await safeJson<{ password: string; code: string }>(c.req);
  const password = body.password ?? "";
  const code = (body.code ?? "").trim();

  const user = await c.env.DB.prepare(
    `SELECT password_hash, totp_secret, recovery_codes_json FROM users WHERE id = ? LIMIT 1`
  )
    .bind(auth.userId)
    .first<{ password_hash: string; totp_secret: string | null; recovery_codes_json: string | null }>();

  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return c.json({ error: "パスワードが正しくありません" }, 401);
  }

  if (user.totp_secret) {
    const totpOk = await verifyTotpCode(user.totp_secret, code);
    const recoveryOk = totpOk ? { matched: true } : await consumeRecoveryCode(user.recovery_codes_json, code);
    if (!totpOk && !recoveryOk.matched) {
      return c.json({ error: "現在の認証コード（またはリカバリーコード）が正しくありません" }, 401);
    }
  }

  await c.env.DB.prepare(
    `UPDATE users
     SET totp_secret = NULL, totp_pending_secret = NULL, totp_enabled = 0, recovery_codes_json = NULL, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(auth.userId)
    .run();

  return c.json({ ok: true });
});

// --- Passkey Management (Authenticated Admin + Step-Up Password Re-Auth) ---

adminRoutes.get("/security/passkeys", async (c) => {
  const auth = c.get("auth")!;
  const { results } = await c.env.DB.prepare(
    `SELECT id, label, device_type, backed_up, created_at, last_used_at
     FROM passkeys
     WHERE user_id = ?
     ORDER BY created_at DESC`
  )
    .bind(auth.userId)
    .all<{
      id: string;
      label: string;
      device_type: string;
      backed_up: number;
      created_at: string;
      last_used_at: string | null;
    }>();

  const passkeys: PasskeyItem[] = results.map((r) => ({
    id: r.id,
    label: r.label,
    device_type: r.device_type,
    backed_up: r.backed_up === 1,
    created_at: r.created_at,
    last_used_at: r.last_used_at,
  }));

  return c.json({ passkeys });
});

adminRoutes.post("/security/passkeys/register/options", async (c) => {
  const auth = c.get("auth")!;
  const originInfo = resolveAllowedWebAuthnOrigin(c);
  if (!originInfo) {
    return c.json({ error: "Forbidden: 許可されていないオリジンです" }, 403);
  }

  // Step-up re-authentication with current password
  const body = await safeJson<{ password: string }>(c.req);
  const password = body.password ?? "";
  const user = await c.env.DB.prepare(`SELECT password_hash FROM users WHERE id = ? LIMIT 1`)
    .bind(auth.userId)
    .first<{ password_hash: string }>();

  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return c.json({ error: "現在のパスワードが正しくありません" }, 401);
  }

  const existing = await c.env.DB.prepare(
    `SELECT credential_id, transports_json FROM passkeys WHERE user_id = ?`
  )
    .bind(auth.userId)
    .all<{ credential_id: string; transports_json: string | null }>();

  const excludeCredentials = existing.results.map((r) => {
    let transports: AuthenticatorTransport[] | undefined;
    try {
      const parsed = r.transports_json ? JSON.parse(r.transports_json) : null;
      if (Array.isArray(parsed)) transports = parsed as AuthenticatorTransport[];
    } catch {
      transports = undefined;
    }
    return { id: r.credential_id, transports };
  });

  const settings = await getPublicSettings(c.env.DB);
  const options = await generateRegistrationOptions({
    rpName: settings.site_title.slice(0, 40) || "CYBER.DOCS",
    rpID: originInfo.expectedRPID,
    userName: auth.username,
    userID: new Uint8Array(new TextEncoder().encode(auth.userId)),
    attestationType: "none",
    excludeCredentials,
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "required",
    },
  });

  const challengeId = await storeWebAuthnChallenge(c, auth.userId, options.challenge, "registration");
  return c.json({ challenge_id: challengeId, options });
});

adminRoutes.post("/security/passkeys/register/verify", async (c) => {
  const auth = c.get("auth")!;
  const originInfo = resolveAllowedWebAuthnOrigin(c);
  if (!originInfo) {
    return c.json({ error: "Forbidden: 許可されていないオリジンです" }, 403);
  }

  const body = await safeJson<{
    challenge_id: string;
    label: string;
    response: RegistrationResponseJSON;
  }>(c.req);
  const challengeId = (body.challenge_id ?? "").trim();
  const label = (body.label ?? "").trim().slice(0, 80) || "Passkey Device";
  const response = body.response;

  if (!challengeId || !response) {
    return c.json({ error: "パスキー登録データが不正です" }, 400);
  }

  const consumed = await consumeWebAuthnChallenge(c.env.DB, challengeId, "registration");
  if (!consumed || consumed.user_id !== auth.userId) {
    return c.json({ error: "登録チャレンジの有効期限が切れました。もう一度お試しください。" }, 400);
  }

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: consumed.challenge,
      expectedOrigin: originInfo.expectedOrigin,
      expectedRPID: originInfo.expectedRPID,
      requireUserVerification: true,
    });
  } catch {
    return c.json({ error: "パスキーの登録検証に失敗しました" }, 400);
  }

  if (!verification.verified || !verification.registrationInfo) {
    return c.json({ error: "パスキーの登録検証に失敗しました" }, 400);
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  const passkeyId = crypto.randomUUID();
  const publicKeyB64 = bytesToBase64Url(credential.publicKey);
  const transportsJson = credential.transports ? JSON.stringify(credential.transports) : null;

  await c.env.DB.prepare(
    `INSERT INTO passkeys (id, user_id, credential_id, public_key, counter, device_type, backed_up, transports_json, label, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
  )
    .bind(
      passkeyId,
      auth.userId,
      credential.id,
      publicKeyB64,
      credential.counter,
      credentialDeviceType,
      credentialBackedUp ? 1 : 0,
      transportsJson,
      label
    )
    .run();

  return c.json({ ok: true, id: passkeyId }, 201);
});

adminRoutes.delete("/security/passkeys/:id", async (c) => {
  const auth = c.get("auth")!;
  const passkeyId = c.req.param("id");
  const body = await safeJson<{ password: string }>(c.req);
  const password = body.password ?? "";

  // Step-up re-authentication with current password
  const user = await c.env.DB.prepare(`SELECT password_hash FROM users WHERE id = ? LIMIT 1`)
    .bind(auth.userId)
    .first<{ password_hash: string }>();

  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return c.json({ error: "現在のパスワードが正しくありません" }, 401);
  }

  await c.env.DB.prepare(`DELETE FROM passkeys WHERE id = ? AND user_id = ?`)
    .bind(passkeyId, auth.userId)
    .run();

  return c.json({ ok: true });
});

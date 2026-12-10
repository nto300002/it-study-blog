import type { AppContext } from "./auth";

export interface AllowedOriginResult {
  expectedOrigin: string;
  expectedRPID: string;
}

export function getAllowedOrigins(env: Env): string[] {
  const raw = String(env.ALLOWED_ORIGINS || "");
  return raw
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

/**
 * Strictly validate request origin against ALLOWED_ORIGINS env var.
 * Never blindly trust Host header or arbitrary preview URLs.
 */
export function resolveAllowedWebAuthnOrigin(c: AppContext): AllowedOriginResult | null {
  const allowed = getAllowedOrigins(c.env);
  if (allowed.length === 0) return null;

  const headerOrigin = c.req.header("origin")?.trim().replace(/\/+$/, "");
  const candidate = headerOrigin || new URL(c.req.url).origin;

  if (!allowed.includes(candidate)) {
    return null;
  }

  try {
    const parsed = new URL(candidate);
    return {
      expectedOrigin: parsed.origin,
      expectedRPID: parsed.hostname,
    };
  } catch {
    return null;
  }
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlToBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const pad = base64.length % 4 === 0 ? "" : "=".repeat(4 - (base64.length % 4));
  const binary = atob(base64 + pad);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface ConsumedChallenge {
  id: string;
  user_id: string | null;
  challenge: string;
  kind: "registration" | "authentication";
}

/**
 * Store a short-lived WebAuthn challenge (5 minutes TTL) and opportunistically clean expired rows.
 */
export async function storeWebAuthnChallenge(
  c: AppContext,
  userId: string | null,
  challenge: string,
  kind: "registration" | "authentication"
): Promise<string> {
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000)
    .toISOString()
    .replace("T", " ")
    .slice(0, 19);

  await c.env.DB.prepare(
    `INSERT INTO webauthn_challenges (id, user_id, challenge, kind, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))`
  )
    .bind(id, userId, challenge, kind, expiresAt)
    .run();

  c.executionCtx.waitUntil(
    c.env.DB.prepare(`DELETE FROM webauthn_challenges WHERE expires_at <= datetime('now')`).run()
  );

  return id;
}

/**
 * Atomically consume a one-time WebAuthn challenge to prevent replay attacks.
 */
export async function consumeWebAuthnChallenge(
  db: D1Database,
  challengeId: string,
  kind: "registration" | "authentication"
): Promise<ConsumedChallenge | null> {
  if (!challengeId) return null;
  const row = await db
    .prepare(
      `DELETE FROM webauthn_challenges
       WHERE id = ? AND kind = ? AND expires_at > datetime('now')
       RETURNING id, user_id, challenge, kind`
    )
    .bind(challengeId, kind)
    .first<ConsumedChallenge>();

  return row ?? null;
}

import type { Context, Next } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { generateSecureToken, sha256Hex } from "./crypto";

export const SESSION_COOKIE_NAME = "cyberdocs_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

export interface AuthSession {
  sessionId: string;
  userId: string;
  username: string;
}

export interface AppVariables {
  auth: AuthSession | null;
}

export type AppContext = Context<{ Bindings: Env; Variables: AppVariables }>;

export function getAllowedUsernames(env: Env): string[] {
  const raw = env.ADMIN_WHITELIST || "admin";
  return raw
    .split(",")
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean);
}

export function isWhitelistedUsername(env: Env, username: string): boolean {
  const allowed = getAllowedUsernames(env);
  return allowed.includes(username.trim().toLowerCase());
}

export function isSecureRequest(c: AppContext): boolean {
  const url = new URL(c.req.url);
  return url.protocol === "https:";
}

export async function getAuthSession(c: AppContext): Promise<AuthSession | null> {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawToken) return null;

  const tokenHash = await sha256Hex(rawToken);
  const row = await c.env.DB.prepare(
    `SELECT s.id AS session_id, s.user_id, u.username, s.expires_at
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > datetime('now')
     LIMIT 1`
  )
    .bind(tokenHash)
    .first<{ session_id: string; user_id: string; username: string; expires_at: string }>();

  if (!row) return null;

  // Enforce whitelist on every authenticated request
  if (!isWhitelistedUsername(c.env, row.username)) {
    return null;
  }

  return {
    sessionId: row.session_id,
    userId: row.user_id,
    username: row.username,
  };
}

export async function createSession(c: AppContext, userId: string): Promise<string> {
  const rawToken = generateSecureToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const sessionId = crypto.randomUUID();
  const userAgent = (c.req.header("user-agent") || "unknown").slice(0, 255);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000)
    .toISOString()
    .replace("T", " ")
    .slice(0, 19);

  await c.env.DB.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))`
  )
    .bind(sessionId, userId, tokenHash, userAgent, expiresAt)
    .run();

  // Opportunistic cleanup of expired sessions
  c.executionCtx.waitUntil(
    c.env.DB.prepare(`DELETE FROM sessions WHERE expires_at <= datetime('now')`).run()
  );

  setCookie(c, SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: isSecureRequest(c),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });

  return sessionId;
}

export async function clearSessionCookie(c: AppContext): Promise<void> {
  const rawToken = getCookie(c, SESSION_COOKIE_NAME);
  if (rawToken) {
    const tokenHash = await sha256Hex(rawToken);
    await c.env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(tokenHash).run();
  }
  deleteCookie(c, SESSION_COOKIE_NAME, { path: "/" });
}

export async function checkLoginRateLimit(
  c: AppContext,
  username: string
): Promise<{ allowed: boolean; retryAfterSeconds?: number; ipHash: string }> {
  const ip =
    c.req.header("cf-connecting-ip") ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    "127.0.0.1";
  const ipHash = await sha256Hex(ip);

  const attempt = await c.env.DB.prepare(
    `SELECT failed_count, locked_until FROM login_attempts WHERE ip_hash = ? AND username = ?`
  )
    .bind(ipHash, username)
    .first<{ failed_count: number; locked_until: string | null }>();

  if (attempt?.locked_until) {
    const lockedMs = Date.parse(attempt.locked_until.replace(" ", "T") + "Z");
    if (Number.isFinite(lockedMs) && lockedMs > Date.now()) {
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil((lockedMs - Date.now()) / 1000),
        ipHash,
      };
    }
  }

  return { allowed: true, ipHash };
}

export async function recordFailedLogin(c: AppContext, ipHash: string, username: string): Promise<void> {
  const existing = await c.env.DB.prepare(
    `SELECT id, failed_count FROM login_attempts WHERE ip_hash = ? AND username = ?`
  )
    .bind(ipHash, username)
    .first<{ id: string; failed_count: number }>();

  const nextCount = (existing?.failed_count ?? 0) + 1;
  const lockedUntil =
    nextCount >= MAX_FAILED_ATTEMPTS
      ? new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000)
          .toISOString()
          .replace("T", " ")
          .slice(0, 19)
      : null;

  if (existing) {
    await c.env.DB.prepare(
      `UPDATE login_attempts SET failed_count = ?, locked_until = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(nextCount, lockedUntil, existing.id)
      .run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO login_attempts (id, ip_hash, username, failed_count, locked_until, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`
    )
      .bind(crypto.randomUUID(), ipHash, username, nextCount, lockedUntil)
      .run();
  }
}

export async function resetFailedLogin(c: AppContext, ipHash: string, username: string): Promise<void> {
  await c.env.DB.prepare(`DELETE FROM login_attempts WHERE ip_hash = ? AND username = ?`)
    .bind(ipHash, username)
    .run();
}

export async function csrfMiddleware(c: AppContext, next: Next) {
  const method = c.req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return next();
  }

  const requestOrigin = new URL(c.req.url).origin;
  const origin = c.req.header("origin");
  const referer = c.req.header("referer");

  if (origin && origin !== requestOrigin) {
    return c.json({ error: "Forbidden: Origin mismatch" }, 403);
  }
  if (!origin && referer) {
    try {
      if (new URL(referer).origin !== requestOrigin) {
        return c.json({ error: "Forbidden: Referer mismatch" }, 403);
      }
    } catch {
      return c.json({ error: "Forbidden: Invalid referer" }, 403);
    }
  }

  return next();
}

export async function requireAdminApi(c: AppContext, next: Next) {
  const auth = await getAuthSession(c);
  if (!auth) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  c.set("auth", auth);
  return next();
}

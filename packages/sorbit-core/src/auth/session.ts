/**
 * Manajemen sesi JWT HS256 & cookie `sorbit-session` / `sorbit-refresh`.
 *
 * - Menandatangani JWT HS256 dengan `node:crypto` (nol dependensi JWT eksternal).
 * - Memeriksa `session_generation` di tabel `users` agar ganti/reset sandi langsung
 *   mencabut seluruh sesi lama.
 * - Mendukung validasi sesi fallback selama masa transisi Strangler Fig (Fase 1-5)
 *   ketika modul `auth` belum sepenuhnya menggantikan autentikasi backend transisi.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import type { SorbitDb } from '../db/sqlite.js';
import { isSecureRequest, parseCookies, serializeCookie } from '../http/utils.js';
import type { SorbitAuthUser, SorbitCoreConfig } from '../types.js';

export const SORBIT_ACCESS_COOKIE = 'sorbit-session';
export const SORBIT_REFRESH_COOKIE = 'sorbit-refresh';

const ACCESS_TTL_SECONDS = 24 * 60 * 60; // 24 jam
const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 hari
const QR_TOKEN_TTL_MS = 5 * 60 * 1000; // 5 menit
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 menit
const RATE_LIMIT_MAX_FAILURES = 10;
const FALLBACK_CACHE_TTL_MS = 5 * 1000;

export type DbUserRow = {
  id: string;
  user_type: string;
  username: string | null;
  password_hash: string | null;
  jwt_secret: string | null;
  status: string;
  session_generation: number;
};

type JwtPayload = {
  sub: string;
  username: string;
  gen: number;
  typ: 'access' | 'refresh';
  iat: number;
  exp: number;
};

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(input: string): Buffer {
  const padLen = (4 - (input.length % 4)) % 4;
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  return Buffer.from(normalized, 'base64');
}

export function loadOrCreateSessionSecret(dataDir: string): string {
  const secretPath = path.join(dataDir, 'session.secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
  } catch {
    // lanjut buat baru
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const fresh = crypto.randomBytes(48).toString('base64');
  fs.writeFileSync(secretPath, `${fresh}\n`, { mode: 0o600 });
  return fresh;
}

export function resolveSigningSecret(db: SorbitDb, dataDir: string, user?: DbUserRow | null): string {
  if (user?.jwt_secret && user.jwt_secret.trim().length >= 16) {
    return user.jwt_secret.trim();
  }
  const row = db
    .prepare("SELECT jwt_secret FROM users WHERE jwt_secret IS NOT NULL AND length(jwt_secret) >= 16 LIMIT 1")
    .get<{ jwt_secret: string }>();
  if (row?.jwt_secret) return row.jwt_secret.trim();
  return loadOrCreateSessionSecret(dataDir);
}

export function signSessionJwt(
  user: { id: string; username: string; sessionGeneration: number },
  secret: string,
  typ: 'access' | 'refresh',
  ttlSeconds = typ === 'access' ? ACCESS_TTL_SECONDS : REFRESH_TTL_SECONDS
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      username: user.username,
      gen: user.sessionGeneration,
      typ,
      iat: now,
      exp: now + ttlSeconds,
    } satisfies JwtPayload)
  );
  const signingInput = `${header}.${payload}`;
  const sig = crypto.createHmac('sha256', secret).update(signingInput).digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

export function verifySessionJwt(
  token: string,
  secret: string,
  expectedType: 'access' | 'refresh'
): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, sigPart] = parts;
  try {
    const header = JSON.parse(base64UrlDecode(headerPart).toString('utf8')) as { alg?: string };
    if (header.alg !== 'HS256') return null;

    const expectedSig = crypto.createHmac('sha256', secret).update(`${headerPart}.${payloadPart}`).digest();
    const actualSig = base64UrlDecode(sigPart);
    if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
      return null;
    }

    const payload = JSON.parse(base64UrlDecode(payloadPart).toString('utf8')) as Partial<JwtPayload>;
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.username !== 'string' ||
      typeof payload.gen !== 'number' ||
      payload.typ !== expectedType ||
      typeof payload.exp !== 'number'
    ) {
      return null;
    }
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp <= now) return null;
    return payload as JwtPayload;
  } catch {
    return null;
  }
}

export function buildAuthCookies(
  req: IncomingMessage,
  user: { id: string; username: string; sessionGeneration: number },
  secret: string,
  remember = true
): string[] {
  const secure = isSecureRequest(req);
  const accessToken = signSessionJwt(user, secret, 'access', ACCESS_TTL_SECONDS);
  const refreshTtl = remember ? REFRESH_TTL_SECONDS : ACCESS_TTL_SECONDS;
  const refreshToken = signSessionJwt(user, secret, 'refresh', refreshTtl);

  return [
    serializeCookie(SORBIT_ACCESS_COOKIE, accessToken, {
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      maxAge: ACCESS_TTL_SECONDS,
    }),
    serializeCookie(SORBIT_REFRESH_COOKIE, refreshToken, {
      path: '/api/auth/refresh',
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      maxAge: refreshTtl,
    }),
  ];
}

export function buildClearAuthCookies(req: IncomingMessage): string[] {
  const secure = isSecureRequest(req);
  return [
    serializeCookie(SORBIT_ACCESS_COOKIE, '', { path: '/', httpOnly: true, sameSite: 'Lax', secure, maxAge: 0 }),
    serializeCookie(SORBIT_REFRESH_COOKIE, '', {
      path: '/api/auth/refresh',
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      maxAge: 0,
    }),
  ];
}

export function findUserById(db: SorbitDb, id: string): DbUserRow | undefined {
  return db
    .prepare(
      'SELECT id, user_type, username, password_hash, jwt_secret, status, session_generation FROM users WHERE id = ? LIMIT 1'
    )
    .get<DbUserRow>(id);
}

export function findPrimaryLocalUser(db: SorbitDb): DbUserRow | undefined {
  return db
    .prepare(
      "SELECT id, user_type, username, password_hash, jwt_secret, status, session_generation FROM users WHERE user_type = 'local' ORDER BY CASE WHEN id = 'system_default_user' THEN 0 ELSE 1 END, created_at ASC LIMIT 1"
    )
    .get<DbUserRow>();
}

export function findUserByUsername(db: SorbitDb, username: string): DbUserRow | undefined {
  return db
    .prepare(
      "SELECT id, user_type, username, password_hash, jwt_secret, status, session_generation FROM users WHERE lower(username) = lower(?) AND status = 'active' LIMIT 1"
    )
    .get<DbUserRow>(username);
}

export class SorbitSessionManager {
  private readonly loginFailures = new Map<string, number[]>();
  private readonly qrTokens = new Map<string, { userId: string; expiresAt: number }>();
  private readonly fallbackCache = new Map<string, { user: SorbitAuthUser | null; expiresAt: number }>();

  isRateLimited(ip: string, now = Date.now()): boolean {
    const entries = (this.loginFailures.get(ip) ?? []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
    if (entries.length === 0) {
      this.loginFailures.delete(ip);
      return false;
    }
    this.loginFailures.set(ip, entries);
    return entries.length >= RATE_LIMIT_MAX_FAILURES;
  }

  recordLoginFailure(ip: string, now = Date.now()): void {
    const entries = (this.loginFailures.get(ip) ?? []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
    entries.push(now);
    this.loginFailures.set(ip, entries);
  }

  clearLoginFailures(ip: string): void {
    this.loginFailures.delete(ip);
  }

  issueQrToken(userId: string, now = Date.now()): { token: string; expires_at_ms: number } {
    this.pruneQrTokens(now);
    const token = crypto.randomBytes(24).toString('base64url');
    const expiresAt = now + QR_TOKEN_TTL_MS;
    this.qrTokens.set(token, { userId, expiresAt });
    return { token, expires_at_ms: expiresAt };
  }

  consumeQrToken(token: string, now = Date.now()): string | null {
    this.pruneQrTokens(now);
    const item = this.qrTokens.get(token);
    if (!item) return null;
    this.qrTokens.delete(token);
    if (item.expiresAt <= now) return null;
    return item.userId;
  }

  clearFallbackCache(): void {
    this.fallbackCache.clear();
  }

  private pruneQrTokens(now: number): void {
    for (const [key, item] of this.qrTokens.entries()) {
      if (item.expiresAt <= now) this.qrTokens.delete(key);
    }
  }

  /**
   * Memverifikasi sesi dari cookie `sorbit-session` secara murni di `@sorbit/core`.
   */
  verifySorbitCookie(req: IncomingMessage, db: SorbitDb, dataDir: string): SorbitAuthUser | null {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SORBIT_ACCESS_COOKIE];
    if (!token) return null;

    const secret = resolveSigningSecret(db, dataDir);
    const payload = verifySessionJwt(token, secret, 'access');
    if (!payload) return null;

    const user = findUserById(db, payload.sub);
    if (!user || user.status !== 'active') return null;
    if (user.session_generation !== payload.gen) return null;

    return {
      id: user.id,
      username: user.username || 'admin',
      userType: user.user_type,
      sessionGeneration: user.session_generation,
    };
  }

  /**
   * Memverifikasi cookie `sorbit-refresh` untuk silent refresh token.
   */
  verifyRefreshCookie(req: IncomingMessage, db: SorbitDb, dataDir: string): DbUserRow | null {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SORBIT_REFRESH_COOKIE];
    if (!token) return null;

    const secret = resolveSigningSecret(db, dataDir);
    const payload = verifySessionJwt(token, secret, 'refresh');
    if (!payload) return null;

    const user = findUserById(db, payload.sub);
    if (!user || user.status !== 'active') return null;
    if (user.session_generation !== payload.gen) return null;
    return user;
  }

  /**
   * Memverifikasi pengguna terautentikasi untuk semua endpoint `@sorbit/core`:
   * 1. Cek cookie asli `sorbit-session`.
   * 2. Jika belum ditemukan dan masih dalam masa transisi (`fallbackBackendPort` / `verifyFallbackSession`),
   *    validasi cookie aktif terhadap sesi backend transisi (di-cache 5 detik).
   */
  async authenticateRequest(
    req: IncomingMessage,
    db: SorbitDb,
    config: SorbitCoreConfig
  ): Promise<SorbitAuthUser | null> {
    const nativeUser = this.verifySorbitCookie(req, db, config.dataDir);
    if (nativeUser) return nativeUser;

    const cookieHeader = req.headers.cookie;
    if (!cookieHeader) return null;

    const now = Date.now();
    const cached = this.fallbackCache.get(cookieHeader);
    if (cached && cached.expiresAt > now) {
      return cached.user;
    }

    let fallbackUser: SorbitAuthUser | null = null;
    if (config.verifyFallbackSession) {
      fallbackUser = await config.verifyFallbackSession(cookieHeader);
    } else if (config.fallbackBackendPort && config.fallbackBackendPort > 0) {
      fallbackUser = await this.queryFallbackAuthUser(config.fallbackBackendPort, cookieHeader);
    }

    this.fallbackCache.set(cookieHeader, {
      user: fallbackUser,
      expiresAt: now + FALLBACK_CACHE_TTL_MS,
    });
    if (this.fallbackCache.size > 64) {
      const oldest = this.fallbackCache.keys().next().value;
      if (oldest !== undefined) this.fallbackCache.delete(oldest);
    }
    return fallbackUser;
  }

  private async queryFallbackAuthUser(backendPort: number, cookieHeader: string): Promise<SorbitAuthUser | null> {
    try {
      const res = await fetch(`http://127.0.0.1:${backendPort}/api/auth/user`, {
        method: 'GET',
        headers: { cookie: cookieHeader },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { success?: boolean; user?: { id?: string; username?: string } };
      if (!body.success || !body.user?.id) return null;
      return {
        id: body.user.id,
        username: body.user.username || 'admin',
        userType: 'local',
        sessionGeneration: 0,
      };
    } catch {
      return null;
    }
  }
}

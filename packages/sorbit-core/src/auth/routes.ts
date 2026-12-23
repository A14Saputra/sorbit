/**
 * Router HTTP modul Auth & WebUI Credentials (`@sorbit/core` Fase 1).
 *
 * Melayani:
 * - POST /login
 * - POST /logout
 * - GET  /api/auth/status
 * - GET  /api/auth/user
 * - POST /api/auth/refresh
 * - POST /api/auth/qr-login
 * - GET  /api/auth/internal/users/system (khusus loopback)
 * - POST /api/webui/change-password
 * - POST /api/webui/change-username
 * - POST /api/webui/reset-password
 * - POST /api/webui/generate-qr-token
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SorbitDb } from '../db/sqlite.js';
import { getClientIp, readJsonBody, sendError, sendJson, sendOk } from '../http/utils.js';
import type { SorbitCoreConfig } from '../types.js';
import { generateStrongPassword, hashPassword, verifyPassword } from './password.js';
import {
  buildAuthCookies,
  buildClearAuthCookies,
  findPrimaryLocalUser,
  findUserById,
  findUserByUsername,
  resolveSigningSecret,
  type SorbitSessionManager,
} from './session.js';

function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
}

export async function handleAuthRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  db: SorbitDb,
  config: SorbitCoreConfig,
  sessions: SorbitSessionManager
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;

  // GET /api/auth/status
  if (method === 'GET' && pathname === '/api/auth/status') {
    const countRow = db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE status = 'active'").get<{ cnt: number }>();
    const userCount = Number(countRow?.cnt ?? 0);
    const primary = findPrimaryLocalUser(db);
    const needsSetup = userCount === 0 || !primary?.password_hash;
    const authUser = await sessions.authenticateRequest(req, db, config);
    sendJson(res, 200, {
      success: true,
      needs_setup: needsSetup,
      user_count: userCount,
      is_authenticated: Boolean(authUser),
    });
    return true;
  }

  // GET /api/auth/user
  if (method === 'GET' && pathname === '/api/auth/user') {
    const authUser = await sessions.authenticateRequest(req, db, config);
    if (!authUser) {
      sendError(res, 401, 'Belum masuk', 'UNAUTHORIZED');
      return true;
    }
    sendJson(res, 200, {
      success: true,
      user: { id: authUser.id, username: authUser.username },
    });
    return true;
  }

  // POST /login
  if (method === 'POST' && pathname === '/login') {
    const ip = getClientIp(req);
    if (sessions.isRateLimited(ip)) {
      sendError(res, 429, 'Terlalu banyak percobaan masuk. Tunggu 1 menit.', 'TOO_MANY_ATTEMPTS');
      return true;
    }

    let body: { username?: string; password?: string; remember?: boolean };
    try {
      body = await readJsonBody<{ username?: string; password?: string; remember?: boolean }>(req, 64 * 1024);
    } catch {
      sendError(res, 400, 'Format permintaan tidak valid', 'INVALID_BODY');
      return true;
    }

    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) {
      sessions.recordLoginFailure(ip);
      sendError(res, 401, 'Username atau kata sandi salah', 'INVALID_CREDENTIALS');
      return true;
    }

    const user = findUserByUsername(db, username);
    const valid = user ? await verifyPassword(password, user.password_hash) : false;
    if (!user || !valid) {
      sessions.recordLoginFailure(ip);
      sendError(res, 401, 'Username atau kata sandi salah', 'INVALID_CREDENTIALS');
      return true;
    }

    sessions.clearLoginFailures(ip);
    const now = Date.now();
    db.prepare('UPDATE users SET last_login = ?, updated_at = ? WHERE id = ?').run(now, now, user.id);

    const secret = resolveSigningSecret(db, config.dataDir, user);
    const cookies = buildAuthCookies(
      req,
      {
        id: user.id,
        username: user.username || username,
        sessionGeneration: user.session_generation,
      },
      secret,
      body.remember !== false
    );

    sendJson(
      res,
      200,
      {
        success: true,
        user: { id: user.id, username: user.username || username },
      },
      { 'set-cookie': cookies }
    );
    return true;
  }

  // POST /logout
  if (method === 'POST' && (pathname === '/logout' || pathname === '/api/auth/logout')) {
    sessions.clearFallbackCache();
    sendJson(res, 200, { success: true }, { 'set-cookie': buildClearAuthCookies(req) });
    return true;
  }

  // POST /api/auth/refresh
  if (method === 'POST' && pathname === '/api/auth/refresh') {
    const user = sessions.verifyRefreshCookie(req, db, config.dataDir);
    if (!user) {
      sendError(res, 401, 'Sesi penyegaran tidak valid atau kedaluwarsa', 'REFRESH_EXPIRED');
      return true;
    }
    const secret = resolveSigningSecret(db, config.dataDir, user);
    const cookies = buildAuthCookies(
      req,
      {
        id: user.id,
        username: user.username || 'admin',
        sessionGeneration: user.session_generation,
      },
      secret,
      true
    );
    sendJson(
      res,
      200,
      {
        success: true,
        user: { id: user.id, username: user.username || 'admin' },
      },
      { 'set-cookie': cookies }
    );
    return true;
  }

  // POST /api/auth/qr-login
  if (method === 'POST' && pathname === '/api/auth/qr-login') {
    let body: { token?: string };
    try {
      body = await readJsonBody<{ token?: string }>(req, 16 * 1024);
    } catch {
      sendError(res, 400, 'Format permintaan tidak valid', 'INVALID_BODY');
      return true;
    }
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const userId = token ? sessions.consumeQrToken(token) : null;
    if (!userId) {
      sendError(res, 401, 'Token QR tidak valid atau kedaluwarsa', 'INVALID_QR_TOKEN');
      return true;
    }
    const user = findUserById(db, userId);
    if (!user || user.status !== 'active') {
      sendError(res, 401, 'Akun tidak aktif', 'UNAUTHORIZED');
      return true;
    }
    const secret = resolveSigningSecret(db, config.dataDir, user);
    const cookies = buildAuthCookies(
      req,
      { id: user.id, username: user.username || 'admin', sessionGeneration: user.session_generation },
      secret,
      true
    );
    sendJson(
      res,
      200,
      {
        success: true,
        user: { id: user.id, username: user.username || 'admin' },
      },
      { 'set-cookie': cookies }
    );
    return true;
  }

  // GET /api/auth/internal/users/system (loopback-only)
  if (method === 'GET' && pathname === '/api/auth/internal/users/system') {
    if (!isLoopbackAddress(req.socket?.remoteAddress)) {
      sendError(res, 403, 'Hanya dapat diakses dari localhost', 'FORBIDDEN');
      return true;
    }
    const user = findPrimaryLocalUser(db);
    sendOk(res, {
      id: user?.id ?? 'system_default_user',
      username: user?.username ?? 'admin',
    });
    return true;
  }

  // POST /api/webui/change-password
  if (method === 'POST' && pathname === '/api/webui/change-password') {
    const authUser = await sessions.authenticateRequest(req, db, config);
    if (!authUser) {
      sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
      return true;
    }
    let body: { new_password?: string };
    try {
      body = await readJsonBody<{ new_password?: string }>(req, 16 * 1024);
    } catch {
      sendError(res, 400, 'Format permintaan tidak valid', 'INVALID_BODY');
      return true;
    }
    const newPassword = typeof body.new_password === 'string' ? body.new_password : '';
    if (newPassword.length < 6) {
      sendError(res, 400, 'Kata sandi baru minimal 6 karakter', 'PASSWORD_TOO_SHORT');
      return true;
    }
    const user = findUserById(db, authUser.id);
    if (!user) {
      sendError(res, 404, 'Akun tidak ditemukan', 'USER_NOT_FOUND');
      return true;
    }
    const newHash = await hashPassword(newPassword);
    const nextGen = user.session_generation + 1;
    const now = Date.now();
    db.prepare('UPDATE users SET password_hash = ?, session_generation = ?, updated_at = ? WHERE id = ?').run(
      newHash,
      nextGen,
      now,
      user.id
    );
    sessions.clearFallbackCache();
    const secret = resolveSigningSecret(db, config.dataDir, user);
    const cookies = buildAuthCookies(
      req,
      { id: user.id, username: user.username || 'admin', sessionGeneration: nextGen },
      secret,
      true
    );
    sendOk(res, { updated: true }, 200, { 'set-cookie': cookies });
    return true;
  }

  // POST /api/webui/change-username
  if (method === 'POST' && pathname === '/api/webui/change-username') {
    const authUser = await sessions.authenticateRequest(req, db, config);
    if (!authUser) {
      sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
      return true;
    }
    let body: { new_username?: string };
    try {
      body = await readJsonBody<{ new_username?: string }>(req, 16 * 1024);
    } catch {
      sendError(res, 400, 'Format permintaan tidak valid', 'INVALID_BODY');
      return true;
    }
    const newUsername = typeof body.new_username === 'string' ? body.new_username.trim() : '';
    if (newUsername.length < 2 || newUsername.length > 64) {
      sendError(res, 400, 'Username harus 2-64 karakter', 'INVALID_USERNAME');
      return true;
    }
    const now = Date.now();
    db.prepare('UPDATE users SET username = ?, updated_at = ? WHERE id = ?').run(newUsername, now, authUser.id);
    const updatedUser = findUserById(db, authUser.id);
    const secret = resolveSigningSecret(db, config.dataDir, updatedUser);
    const cookies = buildAuthCookies(
      req,
      {
        id: authUser.id,
        username: newUsername,
        sessionGeneration: updatedUser?.session_generation ?? authUser.sessionGeneration,
      },
      secret,
      true
    );
    sendOk(res, { username: newUsername }, 200, { 'set-cookie': cookies });
    return true;
  }

  // POST /api/webui/reset-password
  if (method === 'POST' && pathname === '/api/webui/reset-password') {
    const authUser = await sessions.authenticateRequest(req, db, config);
    const allowLocalBootstrap = isLoopbackAddress(req.socket?.remoteAddress);
    if (!authUser && !allowLocalBootstrap) {
      sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
      return true;
    }
    const target = authUser ? findUserById(db, authUser.id) : findPrimaryLocalUser(db);
    const newPassword = generateStrongPassword(16);
    const newHash = await hashPassword(newPassword);
    const now = Date.now();

    if (target) {
      db.prepare('UPDATE users SET password_hash = ?, session_generation = session_generation + 1, updated_at = ? WHERE id = ?').run(
        newHash,
        now,
        target.id
      );
    } else {
      db.prepare(
        "INSERT INTO users (id, user_type, username, password_hash, status, session_generation, created_at, updated_at) VALUES ('system_default_user', 'local', 'admin', ?, 'active', 0, ?, ?)"
      ).run(newHash, now, now);
    }
    sessions.clearFallbackCache();
    sendOk(res, { new_password: newPassword });
    return true;
  }

  // POST /api/webui/generate-qr-token
  if (method === 'POST' && pathname === '/api/webui/generate-qr-token') {
    const authUser = await sessions.authenticateRequest(req, db, config);
    if (!authUser) {
      sendError(res, 401, 'Perlu masuk terlebih dahulu', 'UNAUTHORIZED');
      return true;
    }
    sendOk(res, sessions.issueQrToken(authUser.id));
    return true;
  }

  return false;
}

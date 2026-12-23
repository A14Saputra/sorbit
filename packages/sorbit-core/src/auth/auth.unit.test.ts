import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureCoreFase1Schema, openSorbitDb } from '../db/sqlite.js';
import { createSorbitCoreRouter, parseSorbitCoreModules } from '../router.js';
import { hashPassword } from './password.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

function extractCookiePair(setCookies: string[], name: string): string {
  const found = setCookies.find((c) => c.startsWith(`${name}=`));
  if (!found) return '';
  return found.split(';')[0] || '';
}

async function startAuthTestServer() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-core-auth-'));
  const dbPath = path.join(dir, 'sorbit.db');
  const db = openSorbitDb(dbPath);
  ensureCoreFase1Schema(db);
  const now = Date.now();
  const pwHash = await hashPassword('SandiRahasia123!');
  db.prepare(
    "INSERT INTO users (id, user_type, username, password_hash, status, session_generation, created_at, updated_at) VALUES ('system_default_user', 'local', 'admin', ?, 'active', 0, ?, ?)"
  ).run(pwHash, now, now);
  db.close();

  const router = createSorbitCoreRouter({
    dataDir: dir,
    dbPath,
    enabledModules: parseSorbitCoreModules('all'),
  });

  const server = http.createServer(async (req, res) => {
    const handled = await router.handleRequest(req, res, new URL(req.url || '/', 'http://127.0.0.1'));
    if (!handled) {
      res.writeHead(404).end('not handled');
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  cleanups.push(async () => {
    router.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(dir, { recursive: true, force: true });
  });

  return { baseUrl, dir, dbPath };
}

describe('Modul Auth & WebUI @sorbit/core (Fase 1)', () => {
  it('menjalankan alur login, cookie sorbit-session, refresh, QR login single-use, ganti sandi & logout', async () => {
    const { baseUrl } = await startAuthTestServer();

    // 1. Status sebelum masuk
    const st0 = await (await fetch(`${baseUrl}/api/auth/status`)).json();
    expect(st0).toEqual({ success: true, needs_setup: false, user_count: 1, is_authenticated: false });

    // 2. Login gagal
    const badLogin = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'salah' }),
    });
    expect(badLogin.status).toBe(401);

    // 3. Login berhasil -> terbitkan sorbit-session & sorbit-refresh
    const okLogin = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'SandiRahasia123!', remember: true }),
    });
    expect(okLogin.status).toBe(200);
    const loginBody = (await okLogin.json()) as { success: boolean; user: { id: string; username: string } };
    expect(loginBody.success).toBe(true);
    expect(loginBody.user.username).toBe('admin');

    const cookies = okLogin.headers.getSetCookie();
    const accessCookie = extractCookiePair(cookies, 'sorbit-session');
    const refreshCookie = extractCookiePair(cookies, 'sorbit-refresh');
    expect(accessCookie).toContain('sorbit-session=');
    expect(refreshCookie).toContain('sorbit-refresh=');

    // 4. GET /api/auth/user dengan cookie sorbit-session
    const meRes = await fetch(`${baseUrl}/api/auth/user`, { headers: { cookie: accessCookie } });
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toEqual({ success: true, user: { id: 'system_default_user', username: 'admin' } });

    // 5. Silent refresh dengan sorbit-refresh
    const refRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { cookie: refreshCookie },
    });
    expect(refRes.status).toBe(200);
    expect(extractCookiePair(refRes.headers.getSetCookie(), 'sorbit-session')).toContain('sorbit-session=');

    // 6. QR token -> single-use
    const qrGen = await fetch(`${baseUrl}/api/webui/generate-qr-token`, {
      method: 'POST',
      headers: { cookie: accessCookie },
    });
    expect(qrGen.status).toBe(200);
    const qrPayload = (await qrGen.json()) as { success: boolean; data: { token: string; expires_at_ms: number } };
    expect(qrPayload.data.token.length).toBeGreaterThan(16);

    const qrLogin1 = await fetch(`${baseUrl}/api/auth/qr-login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: qrPayload.data.token }),
    });
    expect(qrLogin1.status).toBe(200);

    // Pakai ulang token yang sama harus ditolak 401
    const qrLogin2 = await fetch(`${baseUrl}/api/auth/qr-login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: qrPayload.data.token }),
    });
    expect(qrLogin2.status).toBe(401);

    // 7. Ganti kata sandi -> mencabut cookie lama lewat kenaikan session_generation
    const chPw = await fetch(`${baseUrl}/api/webui/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: accessCookie },
      body: JSON.stringify({ new_password: 'SandiBaruKuat456!' }),
    });
    expect(chPw.status).toBe(200);
    const freshAccess = extractCookiePair(chPw.headers.getSetCookie(), 'sorbit-session');

    // Cookie lama harus ditolak 401!
    const oldMe = await fetch(`${baseUrl}/api/auth/user`, { headers: { cookie: accessCookie } });
    expect(oldMe.status).toBe(401);

    // Cookie baru diterima 200!
    const newMe = await fetch(`${baseUrl}/api/auth/user`, { headers: { cookie: freshAccess } });
    expect(newMe.status).toBe(200);

    // 8. Ganti username & logout
    const chUser = await fetch(`${baseUrl}/api/webui/change-username`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: freshAccess },
      body: JSON.stringify({ new_username: 'bos_sorbit' }),
    });
    expect(chUser.status).toBe(200);
    expect(await chUser.json()).toEqual({ success: true, data: { username: 'bos_sorbit' } });

    const outRes = await fetch(`${baseUrl}/logout`, { method: 'POST', headers: { cookie: freshAccess } });
    expect(outRes.status).toBe(200);
    expect(outRes.headers.getSetCookie().join(';')).toContain('Max-Age=0');
  });

  it('menerapkan rate-limit 429 setelah 10 percobaan login gagal dalam 1 menit', async () => {
    const { baseUrl } = await startAuthTestServer();
    const attempts = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        fetch(`${baseUrl}/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
          body: JSON.stringify({ username: 'admin', password: `wrong-${i}` }),
        })
      )
    );
    for (const r of attempts) {
      expect(r.status).toBe(401);
    }
    const blocked = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
      body: JSON.stringify({ username: 'admin', password: 'SandiRahasia123!' }),
    });
    expect(blocked.status).toBe(429);
  });
});

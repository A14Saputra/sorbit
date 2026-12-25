import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startWebHost } from '../../web-host/src/index.js';
import { hashPassword } from './auth/password.js';
import { ensureCoreFase1Schema, openSorbitDb } from './db/sqlite.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

describe('Mode Mandiri Fase 6 `@sorbit/core` (Zero-AionCore Standalone)', () => {
  it('menjalankan seluruh Sorbit WebHost tanpa biner aioncore: auth, seluruh modul Fase 1-5, /api/assets/* & /berkas-api/*', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-f6-standalone-'));
    const staticDir = path.join(dir, 'renderer');
    const dataDir = path.join(dir, 'data');
    await fs.mkdir(path.join(staticDir, 'api-assets', 'logos', 'brand'), { recursive: true });
    await fs.mkdir(path.join(staticDir, 'pwa'), { recursive: true });
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(path.join(staticDir, 'index.html'), '<html><body>Sorbit Standalone</body></html>');
    await fs.writeFile(path.join(staticDir, 'api-assets', 'logos', 'brand', 'hermes.svg'), '<svg id="hermes"></svg>');
    await fs.writeFile(path.join(staticDir, 'pwa', 'icon-192.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const dbPath = path.join(dataDir, 'sorbit.db');
    const db = openSorbitDb(dbPath);
    ensureCoreFase1Schema(db);
    const now = Date.now();
    const pwHash = await hashPassword('SandiMandiri6!');
    db.prepare(
      "INSERT INTO users (id, user_type, username, password_hash, status, session_generation, created_at, updated_at) VALUES ('system_default_user', 'local', 'admin', ?, 'active', 0, ?, ?)"
    ).run(pwHash, now, now);
    db.close();

    const handle = await startWebHost({
      app: { version: '1.0.0', isPackaged: false, resourcesPath: dir, userDataPath: dataDir },
      staticDir,
      port: 0,
      allowRemote: false,
      dataDir,
      backend: { kind: 'sorbitCoreStandalone' },
    });
    cleanups.push(async () => {
      await handle.stop();
      await fs.rm(dir, { recursive: true, force: true });
    });

    // 1. Login murni via @sorbit/core (sorbit-session)
    const loginRes = await fetch(`${handle.localUrl}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'SandiMandiri6!' }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.getSetCookie().find((c) => c.startsWith('sorbit-session='))?.split(';')[0] ?? '';
    expect(cookie.startsWith('sorbit-session=')).toBe(true);

    // 2. Status @sorbit/core wajib menampilkan seluruh 20 modul aktif & db sorbit.db
    const status = (await (
      await fetch(`${handle.localUrl}/api/sorbit-core/status`, { headers: { cookie } })
    ).json()) as { data: { active_modules: string[]; db_file: string } };
    expect(status.data.db_file).toBe('sorbit.db');
    expect(status.data.active_modules).toContain('ws');
    expect(status.data.active_modules).toContain('teams');
    expect(status.data.active_modules).toContain('cron');
    expect(status.data.active_modules).toContain('mcp');

    // 3. Aset /api/assets/* disajikan lokal tanpa biner lama (termasuk redirect aion.svg -> icon Sorbit)
    const hermesSvg = await fetch(`${handle.localUrl}/api/assets/logos/brand/hermes.svg`);
    expect(hermesSvg.status).toBe(200);
    expect(await hermesSvg.text()).toContain('hermes');

    const aionLogo = await fetch(`${handle.localUrl}/api/assets/logos/brand/aion.svg`);
    expect(aionLogo.status).toBe(200);
    expect(aionLogo.headers.get('content-type')).toBe('image/png');

    // 4. Rute kustom Sorbit (/berkas-api/daftar) wajib lulus auth memakai @sorbit/core sendiri (tanpa aioncore!)
    expect((await fetch(`${handle.localUrl}/berkas-api/daftar`)).status).toBe(401);
    expect((await fetch(`${handle.localUrl}/berkas-api/daftar`, { headers: { cookie } })).status).toBe(200);
  });
});

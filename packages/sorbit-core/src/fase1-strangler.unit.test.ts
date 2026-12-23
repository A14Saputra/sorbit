import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startStaticServer } from '../../web-host/src/static-server.js';
import { ensureCoreFase1Schema, openSorbitDb } from './db/sqlite.js';
import { parseSorbitCoreModules } from './router.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

async function setupIntegratedStack(modulesSpec: string) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-core-f1-'));
  const staticDir = path.join(root, 'static');
  const dataDir = path.join(root, 'data');
  const workspaceDir = path.join(root, 'workspace');
  await fs.mkdir(staticDir, { recursive: true });
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(workspaceDir, { recursive: true });
  await fs.writeFile(path.join(staticDir, 'index.html'), '<!doctype html><html></html>');

  const dbPath = path.join(dataDir, 'sorbit.db');
  const db = openSorbitDb(dbPath);
  ensureCoreFase1Schema(db);
  const now = Date.now();
  db.prepare(
    "INSERT INTO users (id, user_type, username, password_hash, status, session_generation, created_at, updated_at) VALUES ('system_default_user', 'local', 'admin', '$2b$12$stub', 'active', 0, ?, ?)"
  ).run(now, now);
  db.prepare(
    "INSERT INTO client_preferences (user_id, key, value, updated_at) VALUES ('system_default_user', 'language', '\"id-ID\"', ?), ('system_default_user', 'tools.speechToText', '{\"api_key\":\"rahasia\"}', ?)"
  ).run(now, now);
  db.prepare(
    "INSERT INTO folders (folder_id, resource_uri, resource_canonical, created_at, updated_at) VALUES ('fold-1', ?, ?, ?, ?)"
  ).run(`file://${workspaceDir}`, `file://${workspaceDir}`, now, now);
  db.prepare(
    "INSERT INTO project_explorer (pe_id, project_id, owner_user_id, folder_id, role, created_at, updated_at) VALUES ('pe-1', 'proj-1', 'system_default_user', 'fold-1', 'root', ?, ?)"
  ).run(now, now);
  db.close();

  const fallbackHits: string[] = [];
  const mockBackend = http.createServer((req, res) => {
    fallbackHits.push(`${req.method} ${req.url}`);
    if (req.url === '/api/auth/user') {
      if (req.headers.cookie?.includes('aionui-session=sah')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({ success: true, user: { id: 'system_default_user', username: 'admin' } })
        );
        return;
      }
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ success: false }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ success: true, from: 'fallback' }));
  });
  await new Promise<void>((resolve) => mockBackend.listen(0, '127.0.0.1', () => resolve()));
  const backendPort = (mockBackend.address() as { port: number }).port;

  const handle = await startStaticServer({
    staticDir,
    backendPort,
    port: 0,
    dataDir,
    sorbitCoreDbPath: dbPath,
    sorbitCoreModules: parseSorbitCoreModules(modulesSpec),
  });

  cleanups.push(async () => {
    await handle.stop();
    await new Promise<void>((resolve) => mockBackend.close(() => resolve()));
    await fs.rm(root, { recursive: true, force: true });
  });

  return { baseUrl: handle.localUrl, workspaceDir, fallbackHits };
}

describe('Strangler Fig Fase 1 terintegrasi di @sorbit/web-host', () => {
  it('meneruskan ke backend fallback jika SORBIT_CORE_MODULES kosong (rollback 1 baris)', async () => {
    const { baseUrl, fallbackHits } = await setupIntegratedStack('');
    const res = await fetch(`${baseUrl}/api/settings`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, from: 'fallback' });
    expect(fallbackHits).toContain('GET /api/settings');
  });

  it('melayani Settings, System, FS (termasuk If-Match 409 & path guard) dan Shell dari @sorbit/core', async () => {
    const { baseUrl, workspaceDir, fallbackHits } = await setupIntegratedStack('settings,system,fs,shell');
    const authHeaders = { cookie: 'aionui-session=sah', 'content-type': 'application/json' };

    // 1. GET /api/settings/client tanpa login hanya mengembalikan key tampilan publik (menyembunyikan API key)
    const pubPrefs = (await (await fetch(`${baseUrl}/api/settings/client`)).json()) as {
      success: boolean;
      data: Record<string, unknown>;
    };
    expect(pubPrefs.data.language).toBe('id-ID');
    expect(pubPrefs.data['tools.speechToText']).toBeUndefined();

    // 2. GET /api/settings/client dengan login mengembalikan semuanya, PUT menyimpan & menghapus key
    const authPrefs = (await (await fetch(`${baseUrl}/api/settings/client`, { headers: authHeaders })).json()) as {
      data: Record<string, unknown>;
    };
    expect(authPrefs.data['tools.speechToText']).toEqual({ api_key: 'rahasia' });

    const putRes = await fetch(`${baseUrl}/api/settings/client`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ 'theme.activeId': 'nebula', 'tools.speechToText': null }),
    });
    expect(putRes.status).toBe(200);

    const afterPut = (await (await fetch(`${baseUrl}/api/settings/client`, { headers: authHeaders })).json()) as {
      data: Record<string, unknown>;
    };
    expect(afterPut.data['theme.activeId']).toBe('nebula');
    expect(afterPut.data['tools.speechToText']).toBeUndefined();

    // 3. PATCH & GET /api/settings + GET /api/system/info & /api/sorbit-core/status
    const patchRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ language: 'id-ID', cron_notification_enabled: true }),
    });
    expect(patchRes.status).toBe(200);
    const settingsGet = (await (await fetch(`${baseUrl}/api/settings`, { headers: authHeaders })).json()) as {
      data: { language: string; cron_notification_enabled: boolean };
    };
    expect(settingsGet.data.cron_notification_enabled).toBe(true);

    const sysInfo = (await (await fetch(`${baseUrl}/api/system/info`, { headers: authHeaders })).json()) as {
      data: { platform: string; work_dir: string };
    };
    expect(sysInfo.data.platform).toBe(process.platform);

    const coreStatus = (await (await fetch(`${baseUrl}/api/sorbit-core/status`, { headers: authHeaders })).json()) as {
      data: { engine: string; active_modules: string[] };
    };
    expect(coreStatus.data.engine).toBe('sorbit-core');
    expect(coreStatus.data.active_modules).toEqual(['fs', 'settings', 'shell', 'system']);

    // 4. FS Explorer: write, read, dir, list, content + If-Match 409 Conflict
    const targetFile = path.join(workspaceDir, 'catatan.md');
    expect(
      (
        await fetch(`${baseUrl}/api/fs/write`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ path: targetFile, workspace: workspaceDir, data: '# Halo Sorbit' }),
        })
      ).status
    ).toBe(200);

    const readBody = (await (
      await fetch(`${baseUrl}/api/fs/read`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ path: targetFile, workspace: workspaceDir }),
      })
    ).json()) as { data: string };
    expect(readBody.data).toBe('# Halo Sorbit');

    const metaRes = (await (
      await fetch(`${baseUrl}/api/fs/content/metadata`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ file: { kind: 'project', pe_id: 'pe-1', relative_path: 'catatan.md' } }),
      })
    ).json()) as { data: { name: string; last_modified: number } };
    expect(metaRes.data.name).toBe('catatan.md');

    // Stale If-Match wajib 409 Conflict
    const conflictRes = await fetch(`${baseUrl}/api/fs/content`, {
      method: 'PUT',
      headers: { ...authHeaders, 'if-match': '12345' },
      body: JSON.stringify({
        file: { kind: 'project', pe_id: 'pe-1', relative_path: 'catatan.md' },
        data: 'timpa basi',
      }),
    });
    expect(conflictRes.status).toBe(409);

    // Matching If-Match wajib 200 OK
    const okUpdate = await fetch(`${baseUrl}/api/fs/content`, {
      method: 'PUT',
      headers: { ...authHeaders, 'if-match': String(metaRes.data.last_modified) },
      body: JSON.stringify({
        file: { kind: 'project', pe_id: 'pe-1', relative_path: 'catatan.md' },
        data: '# Diperbarui Aman',
      }),
    });
    expect(okUpdate.status).toBe(200);

    // 5. Keamanan FS: tanpa cookie -> 401; path traversal / file rahasia -> 403
    const unauthFs = await fetch(`${baseUrl}/api/fs/read`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: targetFile }),
    });
    expect(unauthFs.status).toBe(401);

    const forbiddenFs = await fetch(`${baseUrl}/api/fs/read`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ path: '/etc/passwd' }),
    });
    expect(forbiddenFs.status).toBe(403);

    const traversalFs = await fetch(`${baseUrl}/api/fs/content`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ file: { kind: 'project', pe_id: 'pe-1', relative_path: '../../../etc/passwd' } }),
    });
    expect(traversalFs.status).toBe(403);

    // 6. Shell check tool installed (valid vs injection attempt)
    const shCheck = (await (
      await fetch(`${baseUrl}/api/shell/check-tool-installed`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ tool: 'sh' }),
      })
    ).json()) as { data: boolean };
    expect(shCheck.data).toBe(true);

    const injectCheck = (await (
      await fetch(`${baseUrl}/api/shell/check-tool-installed`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ tool: 'sh; rm -rf /' }),
      })
    ).json()) as { data: boolean };
    expect(injectCheck.data).toBe(false);

    // Pastikan endpoint yang diambil alih TIDAK menyentuh fallback backend (hanya /api/auth/user yg dipakai transisi)
    expect(fallbackHits.every((h) => h === 'GET /api/auth/user')).toBe(true);
  });
});

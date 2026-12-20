import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { bersihkanCacheSesi } from './cadangan.js';
import { BERKAS_API_PREFIX, layaniBerkasApi } from './berkas.js';

describe('berkas API (/berkas-api/*)', () => {
  let tmpRoot: string;
  let authServer: http.Server;
  let authPort: number;
  let apiServer: http.Server;
  let apiPort: number;

  beforeAll(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-berkas-test-'));
    await fs.writeFile(path.join(tmpRoot, 'proposal.docx'), 'konten-dokumen-uji', 'utf8');
    await fs.writeFile(path.join(tmpRoot, '.env'), 'SECRET=123', 'utf8');

    authServer = http.createServer((req, res) => {
      if (req.url === '/api/auth/user' && req.headers.cookie?.includes('aionui-session=ok')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ success: true }));
        return;
      }
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ success: false }));
    });
    await new Promise<void>((r) => authServer.listen(0, '127.0.0.1', () => r()));
    authPort = (authServer.address() as { port: number }).port;

    apiServer = http.createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname.startsWith(BERKAS_API_PREFIX)) {
        void layaniBerkasApi(req, res, url, authPort, [tmpRoot]);
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => apiServer.listen(0, '127.0.0.1', () => r()));
    apiPort = (apiServer.address() as { port: number }).port;
  });

  afterAll(async () => {
    bersihkanCacheSesi();
    await new Promise<void>((r) => apiServer.close(() => r()));
    await new Promise<void>((r) => authServer.close(() => r()));
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('menolak akses tanpa sesi login (401)', async () => {
    const target = encodeURIComponent(path.join(tmpRoot, 'proposal.docx'));
    const res = await fetch(`http://127.0.0.1:${apiPort}/berkas-api/info?path=${target}`);
    expect(res.status).toBe(401);
  });

  it('memblokir berkas sensitif (.env) dan jalur di luar whitelist (403)', async () => {
    const envRes = await fetch(
      `http://127.0.0.1:${apiPort}/berkas-api/info?path=${encodeURIComponent(path.join(tmpRoot, '.env'))}`,
      { headers: { cookie: 'aionui-session=ok' } }
    );
    expect(envRes.status).toBe(403);

    const etcRes = await fetch(
      `http://127.0.0.1:${apiPort}/berkas-api/unduh?path=${encodeURIComponent('/etc/passwd')}`,
      { headers: { cookie: 'aionui-session=ok' } }
    );
    expect(etcRes.status).toBe(403);
  });

  it('mengembalikan metadata dan streaming unduhan untuk berkas valid', async () => {
    const target = encodeURIComponent(path.join(tmpRoot, 'proposal.docx'));
    const infoRes = await fetch(`http://127.0.0.1:${apiPort}/berkas-api/info?path=${target}`, {
      headers: { cookie: 'aionui-session=ok' },
    });
    expect(infoRes.status).toBe(200);
    const info = (await infoRes.json()) as { ok: boolean; nama: string; ukuran: number };
    expect(info.ok).toBe(true);
    expect(info.nama).toBe('proposal.docx');
    expect(info.ukuran).toBeGreaterThan(0);

    const dlRes = await fetch(`http://127.0.0.1:${apiPort}/berkas-api/unduh?path=${target}`, {
      headers: { cookie: 'aionui-session=ok' },
    });
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get('content-disposition')).toContain('attachment');
    expect(await dlRes.text()).toBe('konten-dokumen-uji');

    const listRes = await fetch(`http://127.0.0.1:${apiPort}/berkas-api/daftar?kategori=dokumen`, {
      headers: { cookie: 'aionui-session=ok' },
    });
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as { ok: boolean; berkas: Array<{ nama: string; kategori: string }> };
    expect(listData.ok).toBe(true);
    expect(listData.berkas.some((b) => b.nama === 'proposal.docx' && b.kategori === 'dokumen')).toBe(true);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { bersihkanCacheSesi } from './cadangan.js';
import { INBOX_API_PREFIX, layaniInboxApi, type RingkasanInbox } from './inbox.js';

describe('inbox API (/inbox-api/*)', () => {
  let tmpRoot: string;
  let vaultDir: string;
  let laporanPath: string;
  let authServer: http.Server;
  let authPort: number;
  let apiServer: http.Server;
  let apiPort: number;

  beforeAll(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-inbox-test-'));
    vaultDir = path.join(tmpRoot, 'vault');
    await fs.mkdir(path.join(vaultDir, '90-Sistem'), { recursive: true });
    await fs.writeFile(
      path.join(vaultDir, '90-Sistem', 'Usulan-Memori.json'),
      JSON.stringify({
        usulan: [
          { id: 'u1', ringkasan: 'Bos suka penjelasan ringkas tanpa jargon', status: 'menunggu' },
          { id: 'u2', ringkasan: 'Sudah disetujui lama', status: 'disetujui' },
        ],
      }),
      'utf8'
    );
    laporanPath = path.join(tmpRoot, 'kandidat-harian.json');
    await fs.writeFile(
      laporanPath,
      JSON.stringify({
        waktu_wib: '2026-12-20 08:00 WIB',
        total_ditemukan: 42,
        cek_bid: { ringkasan: 'ADA PERUBAHAN di bid #1' },
        pilihan: [{ judul: 'Buat Script Python', url: 'https://example.com/p1', saran_bid: 250000, skor: 9.5 }],
      }),
      'utf8'
    );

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
      if (url.pathname.startsWith(INBOX_API_PREFIX)) {
        void layaniInboxApi(req, res, url, authPort, vaultDir, laporanPath);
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

  it('menolak akses tanpa login (401)', async () => {
    const res = await fetch(`http://127.0.0.1:${apiPort}/inbox-api/ringkasan`);
    expect(res.status).toBe(401);
  });

  it('menggabungkan proyek freelance harian dan usulan memori menunggu', async () => {
    const res = await fetch(`http://127.0.0.1:${apiPort}/inbox-api/ringkasan`, {
      headers: { cookie: 'aionui-session=ok' },
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as RingkasanInbox;
    expect(data.ok).toBe(true);
    expect(data.freelance.tersedia).toBe(true);
    expect(data.freelance.adaBalasanBid).toBe(true);
    expect(data.freelance.pilihan).toHaveLength(1);
    expect(data.memoriUsulan.menunggu).toBe(1);
  });
});

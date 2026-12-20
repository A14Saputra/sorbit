import fs from 'node:fs/promises';
import http, { type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bersihkanCacheSesi } from './cadangan.js';
import { layaniTugasApi, TUGAS_API_PREFIX } from './tugas.js';

const servers: Server[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  bersihkanCacheSesi();
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function startAuthStub(allow: boolean): Promise<number> {
  const srv = http.createServer((_req, res) => {
    res.writeHead(allow ? 200 : 401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: allow }));
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  servers.push(srv);
  return (srv.address() as { port: number }).port;
}

async function startApi(backendPort: number, vaultDir: string): Promise<number> {
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    void layaniTugasApi(req, res, url, backendPort, vaultDir);
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  servers.push(srv);
  return (srv.address() as { port: number }).port;
}

describe('tugas API (/tugas-api/*)', () => {
  it('blocks unauthenticated requests with 401', async () => {
    const authPort = await startAuthStub(false);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-tugas-'));
    tempDirs.push(tmp);
    const port = await startApi(authPort, tmp);
    const res = await fetch(`http://127.0.0.1:${port}${TUGAS_API_PREFIX}daftar`);
    expect(res.status).toBe(401);
  });

  it('adds, toggles, mirrors to markdown, and deletes tasks', async () => {
    const authPort = await startAuthStub(true);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-tugas-'));
    tempDirs.push(tmp);
    const port = await startApi(authPort, tmp);
    const headers = { 'content-type': 'application/json', cookie: 'aionui-session=ok' };

    const addRes = await fetch(`http://127.0.0.1:${port}${TUGAS_API_PREFIX}tambah`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ judul: 'Kirim proposal freelance', kategori: 'Freelance', prioritas: 'tinggi' }),
    });
    expect(addRes.status).toBe(201);
    const added = (await addRes.json()) as { item: { id: string; judul: string }; tugas: unknown[] };
    expect(added.item.judul).toBe('Kirim proposal freelance');

    const mdAfterAdd = await fs.readFile(path.join(tmp, '90-Sistem', 'Tugas-Harian.md'), 'utf8');
    expect(mdAfterAdd).toContain('- [ ] Kirim proposal freelance');

    const toggleRes = await fetch(`http://127.0.0.1:${port}${TUGAS_API_PREFIX}ubah`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: added.item.id, selesai: true }),
    });
    expect(toggleRes.status).toBe(200);
    const mdAfterToggle = await fs.readFile(path.join(tmp, '90-Sistem', 'Tugas-Harian.md'), 'utf8');
    expect(mdAfterToggle).toContain('- [x] Kirim proposal freelance');

    const delRes = await fetch(`http://127.0.0.1:${port}${TUGAS_API_PREFIX}hapus`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: added.item.id }),
    });
    expect(delRes.status).toBe(200);
    const delData = (await delRes.json()) as { tugas: unknown[] };
    expect(delData.tugas).toHaveLength(0);
  });
});

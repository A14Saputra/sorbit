import fs from 'node:fs/promises';
import http, { type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bersihkanCacheSesi } from './cadangan.js';
import {
  OTOMATISASI_API_PREFIX,
  layaniOtomatisasiApi,
  type OtomatisasiOptions,
} from './otomatisasi.js';

const servers: Server[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  bersihkanCacheSesi();
  const closing = servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve())));
  await Promise.all(closing);
  const removing = tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }));
  await Promise.all(removing);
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

async function startApiServer(backendPort: number, opts: OtomatisasiOptions): Promise<number> {
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    void layaniOtomatisasiApi(req, res, url, backendPort, opts);
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  servers.push(srv);
  return (srv.address() as { port: number }).port;
}

describe('otomatisasi API (/otomatisasi-api/*)', () => {
  it('returns 401 when not logged in', async () => {
    const authPort = await startAuthStub(false);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-oto-'));
    tempDirs.push(tmp);
    const port = await startApiServer(authPort, {
      homeDir: tmp,
      vaultDir: path.join(tmp, 'vault'),
      cekLayanan: async () => [],
    });

    const res = await fetch(`http://127.0.0.1:${port}${OTOMATISASI_API_PREFIX}daftar`);
    expect(res.status).toBe(401);
  });

  it('lists automations with status parsed from fixtures and executes allowlisted id', async () => {
    const authPort = await startAuthStub(true);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-oto-'));
    tempDirs.push(tmp);

    const vaultDir = path.join(tmp, 'vault');
    await fs.mkdir(path.join(vaultDir, '90-Sistem'), { recursive: true });
    await fs.writeFile(
      path.join(vaultDir, '90-Sistem', 'Usulan-Memori.json'),
      JSON.stringify({
        terakhirDiperbarui: '2026-12-20T14:30:00.000Z',
        usulan: [
          { id: 'u1', status: 'menunggu' },
          { id: 'u2', status: 'disetujui' },
        ],
      })
    );

    const scriptPath = path.join(tmp, '.hermes', 'scripts', 'sorbit-auto-distill.py');
    await fs.mkdir(path.dirname(scriptPath), { recursive: true });
    await fs.writeFile(scriptPath, '#!/usr/bin/env python3\nprint("ok")\n');

    const runner = vi.fn(async () => ({ ok: true, stdout: 'Berhasil menyaring 2 usulan', stderr: '' }));
    const port = await startApiServer(authPort, {
      homeDir: tmp,
      vaultDir,
      runner,
      cekLayanan: async () => [{ nama: 'Sorbit Web', unit: 'sorbit-web.service', aktif: true, status: 'active' }],
    });

    const listRes = await fetch(`http://127.0.0.1:${port}${OTOMATISASI_API_PREFIX}daftar`, {
      headers: { cookie: 'aionui-session=test-ok' },
    });
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as {
      ok: boolean;
      otomatisasi: Array<{ id: string; status: string; tersedia: boolean; ringkasan: string }>;
      layanan: Array<{ nama: string; aktif: boolean }>;
    };
    expect(listData.ok).toBe(true);
    expect(listData.layanan).toHaveLength(1);
    const autoDistill = listData.otomatisasi.find((i) => i.id === 'auto-distill');
    expect(autoDistill?.tersedia).toBe(true);
    expect(autoDistill?.status).toBe('perlu-tinjau');
    expect(autoDistill?.ringkasan).toContain('1 usulan memori');

    // Reject unknown id (allowlist enforcement)
    const badRes = await fetch(`http://127.0.0.1:${port}${OTOMATISASI_API_PREFIX}jalankan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'aionui-session=test-ok' },
      body: JSON.stringify({ id: 'rm-rf-anything' }),
    });
    expect(badRes.status).toBe(400);
    expect(runner).not.toHaveBeenCalled();

    // Run valid allowlisted id
    const runRes = await fetch(`http://127.0.0.1:${port}${OTOMATISASI_API_PREFIX}jalankan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'aionui-session=test-ok' },
      body: JSON.stringify({ id: 'auto-distill' }),
    });
    expect(runRes.status).toBe(200);
    const runData = (await runRes.json()) as { ok: boolean; id: string; keluaran: string };
    expect(runData.ok).toBe(true);
    expect(runData.keluaran).toContain('Berhasil menyaring 2 usulan');
    expect(runner).toHaveBeenCalledTimes(1);
  });
});

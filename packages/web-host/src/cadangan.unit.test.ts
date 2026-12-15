import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { terapkanPemulihanTertunda } from './cadangan.js';
import { startStaticServer, type StaticServerHandle } from './static-server.js';

const execFileAsync = promisify(execFile);

async function buatDbUji(dbPath: string, nilai: string): Promise<void> {
  await execFileAsync('python3', [
    '-c',
    'import sqlite3, sys\nc = sqlite3.connect(sys.argv[1])\nc.execute("PRAGMA journal_mode=WAL")\nc.execute("CREATE TABLE IF NOT EXISTS uji (v TEXT)")\nc.execute("DELETE FROM uji")\nc.execute("INSERT INTO uji VALUES (?)", (sys.argv[2],))\nc.commit()\nc.close()',
    dbPath,
    nilai,
  ]);
}

async function bacaDbUji(dbPath: string): Promise<string> {
  const { stdout } = await execFileAsync('python3', [
    '-c',
    'import sqlite3, sys\nc = sqlite3.connect(sys.argv[1])\nprint(c.execute("SELECT v FROM uji").fetchone()[0])\nc.close()',
    dbPath,
  ]);
  return stdout.trim();
}

describe('cadangan dan pemulihan (/cadangan-api)', () => {
  let staticDir = '';
  let dataDir = '';
  let handle: StaticServerHandle | null = null;
  let stopBackend: (() => Promise<void>) | null = null;
  let terautentikasi = true;

  beforeEach(async () => {
    terautentikasi = true;
    staticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-static-'));
    await fs.writeFile(path.join(staticDir, 'index.html'), '<!doctype html><title>ok</title>');
    dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-data-'));
    await buatDbUji(path.join(dataDir, 'aionui-backend.db'), 'asli');
    await fs.writeFile(path.join(dataDir, 'extension-states.json'), '{"ok":true}');
    // Berkas rahasia yang tidak boleh pernah masuk ke arsip cadangan.
    await fs.writeFile(path.join(dataDir, 'kredensial.txt'), 'RAHASIA');

    const srv = http.createServer((req, res) => {
      if (req.url === '/api/auth/user') {
        res.writeHead(terautentikasi ? 200 : 401).end();
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const port = (srv.address() as AddressInfo).port;
    stopBackend = () => new Promise<void>((r) => srv.close(() => r()));
    handle = await startStaticServer({ staticDir, backendPort: port, port: 0, dataDir });
  });

  afterEach(async () => {
    if (handle) {
      await handle.stop();
      handle = null;
    }
    if (stopBackend) {
      await stopBackend();
      stopBackend = null;
    }
    await fs.rm(staticDir, { recursive: true, force: true });
    await fs.rm(dataDir, { recursive: true, force: true });
  });

  it('menolak semua permintaan tanpa sesi login (401)', async () => {
    terautentikasi = false;
    const r1 = await fetch(`${handle!.localUrl}/cadangan-api/status`);
    const r2 = await fetch(`${handle!.localUrl}/cadangan-api/unduh`);
    const r3 = await fetch(`${handle!.localUrl}/cadangan-api/pulihkan`, { method: 'POST', body: 'x' });
    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(401);
  });

  it('mengunduh arsip utuh tanpa berkas kredensial, lalu bisa memulihkannya', async () => {
    const unduh = await fetch(`${handle!.localUrl}/cadangan-api/unduh`);
    expect(unduh.status).toBe(200);
    expect(unduh.headers.get('content-type')).toBe('application/gzip');
    const arsipBuf = Buffer.from(await unduh.arrayBuffer());

    // Pastikan arsip tidak membawa kredensial.txt.
    const tmpTar = path.join(os.tmpdir(), `cek-${Date.now()}.tar.gz`);
    await fs.writeFile(tmpTar, arsipBuf);
    const { stdout: daftar } = await execFileAsync('tar', ['-tzf', tmpTar]);
    await fs.rm(tmpTar, { force: true });
    expect(daftar).toContain('aionui-backend.db');
    expect(daftar).toContain('extension-states.json');
    expect(daftar).not.toContain('kredensial.txt');

    // Ubah DB aktif menjadi nilai baru, lalu pulihkan dari arsip lama ('asli').
    await buatDbUji(path.join(dataDir, 'aionui-backend.db'), 'berubah');
    const pulih = await fetch(`${handle!.localUrl}/cadangan-api/pulihkan`, {
      method: 'POST',
      headers: { 'content-type': 'application/gzip' },
      body: arsipBuf,
    });
    expect(pulih.status).toBe(200);
    const jsonPulih = (await pulih.json()) as { ok: boolean; perluRestart: boolean };
    expect(jsonPulih.ok).toBe(true);
    expect(jsonPulih.perluRestart).toBe(true);

    const st = await fetch(`${handle!.localUrl}/cadangan-api/status`);
    expect(((await st.json()) as { adaTertunda: boolean }).adaTertunda).toBe(true);

    // Simulasi restart webui: terapkan pemulihan sebelum backend mulai.
    const diterapkan = await terapkanPemulihanTertunda(dataDir);
    expect(diterapkan).toBe(true);
    expect(await bacaDbUji(path.join(dataDir, 'aionui-backend.db'))).toBe('asli');
    expect(await bacaDbUji(path.join(dataDir, 'aionui-backend.db.sebelum-pulihkan'))).toBe('berubah');
  });

  it('menolak arsip rusak dan jalur berbahaya (path traversal)', async () => {
    const rusak = await fetch(`${handle!.localUrl}/cadangan-api/pulihkan`, {
      method: 'POST',
      body: Buffer.from('bukan gzip'),
    });
    expect(rusak.status).toBe(400);

    // Arsip tar berisi entri '../jahat' harus ditolak.
    const tmp = path.join(os.tmpdir(), `jahat-${Date.now()}.tar.gz`);
    await execFileAsync('python3', [
      '-c',
      'import io, sys, tarfile\nwith tarfile.open(sys.argv[1], "w:gz") as tf:\n    ti = tarfile.TarInfo("../jahat")\n    b = b"x"\n    ti.size = len(b)\n    tf.addfile(ti, io.BytesIO(b))',
      tmp,
    ]);
    const jahatBuf = await fs.readFile(tmp);
    await fs.rm(tmp, { force: true });

    const rJahat = await fetch(`${handle!.localUrl}/cadangan-api/pulihkan`, {
      method: 'POST',
      body: jahatBuf,
    });
    expect(rJahat.status).toBe(400);
  });
});

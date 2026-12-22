import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  ambilGrafCatatan,
  ambilKonteksMemori,
  ambilTautanCatatan,
  cariCatatan,
  ekstrakTags,
  ekstrakWikilinks,
} from './memori.js';
import { startStaticServer, type StaticServerHandle } from './static-server.js';

describe('memori & /catatan-api/*', () => {
  let vaultDir = '';
  let staticDir = '';
  let handle: StaticServerHandle | null = null;
  let stopBackend: (() => Promise<void>) | null = null;

  beforeEach(async () => {
    vaultDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-memori-vault-'));
    staticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sorbit-memori-static-'));
    await fs.writeFile(path.join(staticDir, 'index.html'), '<!doctype html><title>sorbit</title>');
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
    await fs.rm(vaultDir, { recursive: true, force: true });
    await fs.rm(staticDir, { recursive: true, force: true });
  });

  it('mencari catatan berdasarkan isi dan memprioritaskan catatan terkurasi', async () => {
    await fs.mkdir(path.join(vaultDir, '30-Tim Freelance Coding'), { recursive: true });
    await fs.mkdir(path.join(vaultDir, '50-Percakapan'), { recursive: true });

    await fs.writeFile(
      path.join(vaultDir, '30-Tim Freelance Coding/Tim Freelance.md'),
      '# Tim Freelance\n\nTarget utama adalah proyek Python dan automation di Projects.co.id.\nSelalu berhenti di draf sebelum kirim bid.'
    );
    await fs.writeFile(
      path.join(vaultDir, '50-Percakapan/2026-12-19 Obrolan Freelance.md'),
      '---\nid: 1\n---\n# Obrolan\n\nKemarin sempat bahas proyek freelance Python sebentar.'
    );

    const hasil = await cariCatatan(vaultDir, 'aturan proyek freelance python');
    expect(hasil.length).toBeGreaterThanOrEqual(2);
    expect(hasil[0].path).toBe('30-Tim Freelance Coding/Tim Freelance.md');
    expect(hasil[0].cuplikan).toContain('Python');
  });

  it('mengambil Memori Inti dan catatan relevan, serta melewati pesan sapaan umum', async () => {
    await fs.writeFile(
      path.join(vaultDir, '00-Memori-Inti.md'),
      '# Memori Inti\n\n- Panggil pengguna Bos.\n- Proyek utama: Sorbit dan Tim Freelance.'
    );
    await fs.mkdir(path.join(vaultDir, '10-Tim Trading'), { recursive: true });
    await fs.writeFile(
      path.join(vaultDir, '10-Tim Trading/Aturan Trading.md'),
      '# Aturan Trading\n\nHanya pakai akun demo. Risiko maksimal 1% per transaksi.'
    );

    const sapaan = await ambilKonteksMemori(vaultDir, 'halo pagi');
    expect(sapaan.sumber).toHaveLength(1);
    expect(sapaan.sumber[0].inti).toBe(true);
    expect(sapaan.teks).toContain('Memori Inti');
    expect(sapaan.teks).not.toContain('Aturan Trading');

    const relevan = await ambilKonteksMemori(vaultDir, 'bagaimana aturan trading akun demo?');
    expect(relevan.sumber.map((s) => s.path)).toEqual([
      '00-Memori-Inti.md',
      '10-Tim Trading/Aturan Trading.md',
    ]);
    expect(relevan.teks).toContain('Risiko maksimal 1%');
  });

  it('mewajibkan login pada /catatan-api/* dan mencegah timpa saat buatBaru=true', async () => {
    const backend = http.createServer((req, res) => {
      if (req.url === '/api/auth/user') {
        const ok = req.headers.cookie?.includes('aionui-session=sah');
        res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
        res.end(JSON.stringify(ok ? { user: 'bos' } : { error: 'unauthorized' }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', () => resolve()));
    const port = (backend.address() as AddressInfo).port;
    stopBackend = () => new Promise<void>((r) => backend.close(() => r()));

    handle = await startStaticServer({
      staticDir,
      backendPort: port,
      port: 0,
      catatanVault: vaultDir,
    });

    // Tanpa cookie sesi → ditolak 401
    const ditolak = await fetch(`${handle.localUrl}/catatan-api/daftar`);
    expect(ditolak.status).toBe(401);

    const headers = {
      cookie: 'aionui-session=sah',
      'content-type': 'application/json',
    };

    // Simpan catatan baru pertama
    const r1 = await fetch(`${handle.localUrl}/catatan-api/simpan`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ path: '00-Masuk/2026-12-19 catatan baru.md', isi: '# Pertama', buatBaru: true }),
    });
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as { ok: boolean; path: string };
    expect(j1.path).toBe('00-Masuk/2026-12-19 catatan baru.md');

    // Simpan catatan baru kedua dengan nama sama → tidak menimpa, dapat akhiran (2)
    const r2 = await fetch(`${handle.localUrl}/catatan-api/simpan`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ path: '00-Masuk/2026-12-19 catatan baru.md', isi: '# Kedua', buatBaru: true }),
    });
    expect(r2.status).toBe(200);
    const j2 = (await r2.json()) as { ok: boolean; path: string };
    expect(j2.path).toBe('00-Masuk/2026-12-19 catatan baru (2).md');

    const isiPertama = await fs.readFile(path.join(vaultDir, '00-Masuk/2026-12-19 catatan baru.md'), 'utf8');
    expect(isiPertama).toBe('# Pertama');

    // Endpoint /catatan-api/cari & /catatan-api/konteks
    const rCari = await fetch(`${handle.localUrl}/catatan-api/cari?q=Pertama`, {
      headers: { cookie: 'aionui-session=sah' },
    });
    expect(rCari.status).toBe(200);
    const jCari = (await rCari.json()) as { hasil: Array<{ path: string }> };
    expect(jCari.hasil[0].path).toBe('00-Masuk/2026-12-19 catatan baru.md');

    // Ubah judul catatan
    const rUbah = await fetch(`${handle.localUrl}/catatan-api/ubah-nama`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ path: '00-Masuk/2026-12-19 catatan baru.md', namaBaru: 'Catatan Penting Bos' }),
    });
    expect(rUbah.status).toBe(200);
    const jUbah = (await rUbah.json()) as { ok: boolean; path: string };
    expect(jUbah.path).toBe('00-Masuk/Catatan Penting Bos.md');

    // Arsipkan catatan → pindah ke 99-Arsip/ dan tidak lagi dipakai konteks memori AI
    const rArsip = await fetch(`${handle.localUrl}/catatan-api/arsip`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ path: '00-Masuk/Catatan Penting Bos.md' }),
    });
    expect(rArsip.status).toBe(200);
    const jArsip = (await rArsip.json()) as { ok: boolean; path: string };
    expect(jArsip.path).toBe('99-Arsip/Catatan Penting Bos.md');

    const konteksSetelahArsip = await ambilKonteksMemori(vaultDir, 'Catatan Penting Bos Pertama');
    expect(konteksSetelahArsip.sumber.some((s) => s.path.startsWith('99-Arsip/'))).toBe(false);

    // Pulihkan catatan dari Arsip → kembali ke 00-Masuk/
    const rPulih = await fetch(`${handle.localUrl}/catatan-api/pulihkan`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ path: '99-Arsip/Catatan Penting Bos.md' }),
    });
    expect(rPulih.status).toBe(200);
    const jPulih = (await rPulih.json()) as { ok: boolean; path: string };
    expect(jPulih.path).toBe('00-Masuk/Catatan Penting Bos.md');

    // Pindah folder ke folder baru & cek /catatan-api/folder
    const rPindah = await fetch(`${handle.localUrl}/catatan-api/pindah`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ path: '00-Masuk/Catatan Penting Bos.md', folderTujuan: '60-Riset' }),
    });
    expect(rPindah.status).toBe(200);
    const jPindah = (await rPindah.json()) as { ok: boolean; path: string };
    expect(jPindah.path).toBe('60-Riset/Catatan Penting Bos.md');

    // Tolak path traversal pada pindah folder
    const rPindahBuruk = await fetch(`${handle.localUrl}/catatan-api/pindah`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ path: '60-Riset/Catatan Penting Bos.md', folderTujuan: '../keluar' }),
    });
    expect(rPindahBuruk.status).toBe(400);

    const rFolder = await fetch(`${handle.localUrl}/catatan-api/folder`, {
      headers: { cookie: 'aionui-session=sah' },
    });
    expect(rFolder.status).toBe(200);
    const jFolder = (await rFolder.json()) as { folders: string[] };
    expect(jFolder.folders).toContain('00-Masuk');
    expect(jFolder.folders).toContain('60-Riset');
  });

  it('mengekstrak #tag, [[Wikilink]], backlinks, dan data graf pengetahuan Mini-Obsidian', async () => {
    expect(
      ekstrakTags(
        '---\ntags: [Trading, "Ide"]\n---\n# Judul\nPakai #setup-pagi dan #risk/1pct, abaikan `#kode`, #070b18, #42, dan https://a.id/#frag'
      )
    ).toEqual(['ide', 'risk/1pct', 'setup-pagi', 'trading']);

    expect(
      ekstrakWikilinks(
        'Lihat [[Aturan Trading]], [[Ide Shorts|Shorts]], [[Mulai#Ringkasan]], abaikan `[[DalamKode]]` dan [[SORBIT_MEMORI]]'
      )
    ).toEqual(['Aturan Trading', 'Ide Shorts', 'Mulai']);

    await fs.mkdir(path.join(vaultDir, '10-Tim Trading'), { recursive: true });
    await fs.mkdir(path.join(vaultDir, '50-Percakapan'), { recursive: true });
    await fs.writeFile(
      path.join(vaultDir, 'Mulai.md'),
      '# Mulai\n\nRujuk ke [[Aturan Trading]] dan [[Belum Ada]].\n#pusat'
    );
    await fs.writeFile(
      path.join(vaultDir, '10-Tim Trading/Aturan Trading.md'),
      '# Aturan Trading\n\nKembali ke [[Mulai]].\n#trading #disiplin'
    );
    await fs.writeFile(
      path.join(vaultDir, '50-Percakapan/Obrolan.md'),
      '# Obrolan\n\nBahas [[Aturan Trading]].'
    );

    const tautanAturan = await ambilTautanCatatan(vaultDir, '10-Tim Trading/Aturan Trading.md');
    expect(tautanAturan.tags).toEqual(['disiplin', 'trading']);
    expect(tautanAturan.keluar).toEqual([{ target: 'Mulai', path: 'Mulai.md', judul: 'Mulai' }]);
    expect(tautanAturan.masuk.map((m) => m.path)).toEqual(['Mulai.md', '50-Percakapan/Obrolan.md']);

    const tautanMulai = await ambilTautanCatatan(vaultDir, 'Mulai.md');
    expect(tautanMulai.keluar).toEqual([
      { target: 'Aturan Trading', path: '10-Tim Trading/Aturan Trading.md', judul: 'Aturan Trading' },
      { target: 'Belum Ada', path: null, judul: 'Belum Ada' },
    ]);

    const grafDefault = await ambilGrafCatatan(vaultDir);
    expect(grafDefault.nodes.map((n) => n.id).toSorted()).toEqual(['10-Tim Trading/Aturan Trading.md', 'Mulai.md']);
    expect(grafDefault.edges).toHaveLength(1);

    const grafSemua = await ambilGrafCatatan(vaultDir, { sertakanPercakapan: true });
    expect(grafSemua.nodes).toHaveLength(3);
    expect(grafSemua.edges).toHaveLength(2);
  });
});

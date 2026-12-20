/**
 * Layanan Papan Tugas & Fokus Harian Sorbit (`/tugas-api/*`).
 *
 * Menyimpan daftar tugas Bos di `<vaultDir>/90-Sistem/Tugas.json` sekaligus
 * menuliskan cermin ringkas `<vaultDir>/90-Sistem/Tugas-Harian.md` agar agen AI
 * bisa ikut membaca daftar tugas aktif melalui memori catatan.
 *
 * Wajib sesi login Sorbit (`sudahMasuk`).
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { sudahMasuk } from './cadangan.js';

export const TUGAS_API_PREFIX = '/tugas-api/';

export type PrioritasTugas = 'tinggi' | 'sedang' | 'rendah';

export type ItemTugas = {
  id: string;
  judul: string;
  kategori: string;
  prioritas: PrioritasTugas;
  tenggat?: string;
  selesai: boolean;
  dibuatPada: string;
  diperbaruiPada: string;
};

type BerkasTugas = {
  versi: 1;
  diperbaruiPada: string;
  tugas: ItemTugas[];
};

function kirimJson(res: ServerResponse, kode: number, data: unknown): void {
  res.writeHead(kode, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

async function bacaJsonBody(req: IncomingMessage, maxBytes = 16_384): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) return null;
    chunks.push(buf);
  }
  if (total === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function normalisasiPrioritas(val: unknown): PrioritasTugas {
  if (val === 'tinggi' || val === 'rendah' || val === 'sedang') return val;
  return 'sedang';
}

function jalurJsonTugas(vaultDir: string): string {
  return path.join(vaultDir, '90-Sistem', 'Tugas.json');
}

function jalurMarkdownTugas(vaultDir: string): string {
  return path.join(vaultDir, '90-Sistem', 'Tugas-Harian.md');
}

export async function bacaDaftarTugas(vaultDir: string): Promise<ItemTugas[]> {
  try {
    const raw = await fs.readFile(jalurJsonTugas(vaultDir), 'utf8');
    const parsed = JSON.parse(raw) as Partial<BerkasTugas>;
    if (!Array.isArray(parsed.tugas)) return [];
    return parsed.tugas
      .filter((t): t is ItemTugas => Boolean(t && typeof t.id === 'string' && typeof t.judul === 'string'))
      .map((t) => ({
        id: t.id,
        judul: t.judul.slice(0, 200),
        kategori: typeof t.kategori === 'string' && t.kategori.trim() ? t.kategori.trim().slice(0, 40) : 'Umum',
        prioritas: normalisasiPrioritas(t.prioritas),
        tenggat: typeof t.tenggat === 'string' && t.tenggat.trim() ? t.tenggat.trim().slice(0, 40) : undefined,
        selesai: Boolean(t.selesai),
        dibuatPada: typeof t.dibuatPada === 'string' ? t.dibuatPada : new Date().toISOString(),
        diperbaruiPada: typeof t.diperbaruiPada === 'string' ? t.diperbaruiPada : new Date().toISOString(),
      }));
  } catch {
    return [];
  }
}

function renderMarkdownTugas(daftar: ItemTugas[]): string {
  const aktif = daftar.filter((t) => !t.selesai);
  const selesai = daftar.filter((t) => t.selesai).slice(0, 15);
  const baris: string[] = [
    '# Papan Tugas & Fokus Harian Bos',
    '',
    '_Disinkronkan otomatis dari halaman Tugas Sorbit agar agen AI ikut tahu prioritas harian Bos._',
    '',
    '## Tugas Aktif',
  ];

  if (aktif.length === 0) {
    baris.push('- (Belum ada tugas aktif)');
  } else {
    for (const item of aktif) {
      const meta = [item.kategori, item.prioritas !== 'sedang' ? `prioritas ${item.prioritas}` : '', item.tenggat ? `tenggat ${item.tenggat}` : '']
        .filter(Boolean)
        .join(' · ');
      baris.push(`- [ ] ${item.judul}${meta ? ` _(${meta})_` : ''}`);
    }
  }

  if (selesai.length > 0) {
    baris.push('', '## Baru Selesai');
    for (const item of selesai) {
      baris.push(`- [x] ${item.judul}`);
    }
  }

  baris.push('');
  return baris.join('\n');
}

async function simpanDaftarTugas(vaultDir: string, daftar: ItemTugas[]): Promise<void> {
  const dir = path.join(vaultDir, '90-Sistem');
  await fs.mkdir(dir, { recursive: true });
  const payload: BerkasTugas = {
    versi: 1,
    diperbaruiPada: new Date().toISOString(),
    tugas: daftar,
  };
  await Promise.all([
    fs.writeFile(jalurJsonTugas(vaultDir), JSON.stringify(payload, null, 2) + '\n', 'utf8'),
    fs.writeFile(jalurMarkdownTugas(vaultDir), renderMarkdownTugas(daftar), 'utf8'),
  ]);
}

export async function layaniTugasApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  backendPort: number,
  vaultDir: string
): Promise<void> {
  if (!(await sudahMasuk(req, backendPort))) {
    kirimJson(res, 401, { error: 'PERLU_MASUK' });
    return;
  }

  const sub = url.pathname.slice(TUGAS_API_PREFIX.length);

  if (req.method === 'GET' && sub === 'daftar') {
    const tugas = await bacaDaftarTugas(vaultDir);
    kirimJson(res, 200, { ok: true, tugas });
    return;
  }

  if (req.method === 'POST' && sub === 'tambah') {
    const body = await bacaJsonBody(req);
    const judul = typeof body?.judul === 'string' ? body.judul.trim().slice(0, 200) : '';
    if (!judul) {
      kirimJson(res, 400, { error: 'JUDUL_KOSONG' });
      return;
    }
    const now = new Date().toISOString();
    const item: ItemTugas = {
      id: `tgs-${crypto.randomBytes(6).toString('hex')}`,
      judul,
      kategori:
        typeof body?.kategori === 'string' && body.kategori.trim() ? body.kategori.trim().slice(0, 40) : 'Harian',
      prioritas: normalisasiPrioritas(body?.prioritas),
      tenggat: typeof body?.tenggat === 'string' && body.tenggat.trim() ? body.tenggat.trim().slice(0, 40) : undefined,
      selesai: false,
      dibuatPada: now,
      diperbaruiPada: now,
    };
    const daftar = await bacaDaftarTugas(vaultDir);
    daftar.unshift(item);
    await simpanDaftarTugas(vaultDir, daftar);
    kirimJson(res, 201, { ok: true, item, tugas: daftar });
    return;
  }

  if (req.method === 'POST' && sub === 'ubah') {
    const body = await bacaJsonBody(req);
    const id = typeof body?.id === 'string' ? body.id : '';
    if (!id) {
      kirimJson(res, 400, { error: 'ID_KOSONG' });
      return;
    }
    const daftar = await bacaDaftarTugas(vaultDir);
    const idx = daftar.findIndex((t) => t.id === id);
    if (idx < 0) {
      kirimJson(res, 404, { error: 'TUGAS_TIDAK_DITEMUKAN' });
      return;
    }
    const lama = daftar[idx];
    const baru: ItemTugas = {
      ...lama,
      judul:
        typeof body?.judul === 'string' && body.judul.trim() ? body.judul.trim().slice(0, 200) : lama.judul,
      kategori:
        typeof body?.kategori === 'string' && body.kategori.trim()
          ? body.kategori.trim().slice(0, 40)
          : lama.kategori,
      prioritas: body?.prioritas !== undefined ? normalisasiPrioritas(body.prioritas) : lama.prioritas,
      tenggat:
        body?.tenggat === null || body?.tenggat === ''
          ? undefined
          : typeof body?.tenggat === 'string'
            ? body.tenggat.trim().slice(0, 40)
            : lama.tenggat,
      selesai: typeof body?.selesai === 'boolean' ? body.selesai : lama.selesai,
      diperbaruiPada: new Date().toISOString(),
    };
    daftar[idx] = baru;
    await simpanDaftarTugas(vaultDir, daftar);
    kirimJson(res, 200, { ok: true, item: baru, tugas: daftar });
    return;
  }

  if (req.method === 'POST' && sub === 'hapus') {
    const body = await bacaJsonBody(req);
    const id = typeof body?.id === 'string' ? body.id : '';
    if (!id) {
      kirimJson(res, 400, { error: 'ID_KOSONG' });
      return;
    }
    const daftar = await bacaDaftarTugas(vaultDir);
    const sisa = daftar.filter((t) => t.id !== id);
    await simpanDaftarTugas(vaultDir, sisa);
    kirimJson(res, 200, { ok: true, tugas: sisa });
    return;
  }

  kirimJson(res, 404, { error: 'TIDAK_DITEMUKAN' });
}

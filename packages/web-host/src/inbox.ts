/**
 * Layanan Ringkasan Harian Agen — Agent Inbox (`/inbox-api/*`).
 *
 * Mengumpulkan kabar penting dari hasil kerja agen untuk ditampilkan ringkas di Beranda:
 * 1. Pilihan 1-3 proyek freelance harian terbaru + kabar balasan bid klien.
 * 2. Jumlah usulan memori baru (Auto-Distill) yang menunggu persetujuan Bos.
 * 3. Ringkasan catatan terbaru di vault.
 *
 * Wajib sesi login Sorbit (`sudahMasuk`).
 */

import fs from 'node:fs/promises';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { sudahMasuk } from './cadangan.js';
import { bacaDaftarTugas } from './tugas.js';

export const INBOX_API_PREFIX = '/inbox-api/';

export type ProyekInbox = {
  nomor: number;
  judul: string;
  url: string;
  saranBid?: number;
  bidCount?: number;
  skor?: number;
};

export type RingkasanInbox = {
  ok: true;
  waktuDiambil: number;
  freelance: {
    tersedia: boolean;
    waktuWib: string | null;
    totalDitemukan: number;
    adaBalasanBid: boolean;
    ringkasanBid: string | null;
    pilihan: ProyekInbox[];
  };
  memoriUsulan: {
    menunggu: number;
    contoh: Array<{ id: string; ringkasan: string }>;
  };
  tugasAktif?: {
    jumlah: number;
    contoh: Array<{ id: string; judul: string; prioritas: string }>;
  };
  briefing?: {
    waktuWib: string;
    ringkasan: string;
    poin: string[];
  } | null;
};

function kirimJson(res: ServerResponse, kode: number, data: unknown): void {
  res.writeHead(kode, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

export function defaultFreelanceLaporanPath(): string {
  return path.join(os.homedir(), 'proyek', 'Freelance', 'laporan', 'kandidat-harian.json');
}

async function bacaFreelanceHarian(laporanPath: string): Promise<RingkasanInbox['freelance']> {
  try {
    const raw = await fs.readFile(laporanPath, 'utf8');
    const data = JSON.parse(raw) as {
      waktu_wib?: string;
      total_ditemukan?: number;
      cek_bid?: { ringkasan?: string };
      pilihan?: Array<{
        judul?: string;
        url?: string;
        saran_bid?: number;
        bid_count?: number;
        skor?: number;
      }>;
    };
    const ringkasanBid = typeof data.cek_bid?.ringkasan === 'string' ? data.cek_bid.ringkasan.trim() : null;
    const adaBalasanBid = Boolean(ringkasanBid && /ADA PERUBAHAN|pesan baru/i.test(ringkasanBid));
    const pilihan: ProyekInbox[] = Array.isArray(data.pilihan)
      ? data.pilihan.slice(0, 3).map((item, idx) => ({
          nomor: idx + 1,
          judul: String(item.judul || `Proyek #${idx + 1}`).slice(0, 140),
          url: String(item.url || ''),
          saranBid: typeof item.saran_bid === 'number' ? item.saran_bid : undefined,
          bidCount: typeof item.bid_count === 'number' ? item.bid_count : undefined,
          skor: typeof item.skor === 'number' ? item.skor : undefined,
        }))
      : [];

    return {
      tersedia: pilihan.length > 0 || Boolean(ringkasanBid),
      waktuWib: typeof data.waktu_wib === 'string' ? data.waktu_wib : null,
      totalDitemukan: typeof data.total_ditemukan === 'number' ? data.total_ditemukan : pilihan.length,
      adaBalasanBid,
      ringkasanBid: ringkasanBid ? ringkasanBid.slice(0, 400) : null,
      pilihan,
    };
  } catch {
    return {
      tersedia: false,
      waktuWib: null,
      totalDitemukan: 0,
      adaBalasanBid: false,
      ringkasanBid: null,
      pilihan: [],
    };
  }
}

async function bacaUsulanMemoriMenunggu(vaultDir: string): Promise<RingkasanInbox['memoriUsulan']> {
  try {
    const file = path.join(vaultDir, '90-Sistem', 'Usulan-Memori.json');
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as {
      usulan?: Array<{ id?: string; ringkasan?: string; status?: string }>;
    };
    const menungguList = (parsed.usulan ?? []).filter(
      (item) => item && item.status === 'menunggu' && typeof item.id === 'string' && typeof item.ringkasan === 'string'
    );
    return {
      menunggu: menungguList.length,
      contoh: menungguList.slice(0, 3).map((item) => ({
        id: String(item.id),
        ringkasan: String(item.ringkasan).slice(0, 160),
      })),
    };
  } catch {
    return { menunggu: 0, contoh: [] };
  }
}

async function bacaBriefingHarian(vaultDir: string): Promise<RingkasanInbox['briefing']> {
  try {
    const raw = await fs.readFile(path.join(vaultDir, '90-Sistem', 'Briefing-Harian.json'), 'utf8');
    const data = JSON.parse(raw) as { waktuWib?: string; ringkasan?: string; poin?: unknown[] };
    if (typeof data.ringkasan !== 'string' || !data.ringkasan.trim()) return null;
    return {
      waktuWib: typeof data.waktuWib === 'string' ? data.waktuWib : '',
      ringkasan: data.ringkasan.trim().slice(0, 220),
      poin: Array.isArray(data.poin)
        ? data.poin.filter((p): p is string => typeof p === 'string').slice(0, 4)
        : [],
    };
  } catch {
    return null;
  }
}

export async function layaniInboxApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  backendPort: number,
  vaultDir: string,
  freelanceLaporanPath: string = defaultFreelanceLaporanPath()
): Promise<void> {
  if (req.method !== 'GET') {
    kirimJson(res, 405, { error: 'METODE_TIDAK_DIDUKUNG' });
    return;
  }

  if (!(await sudahMasuk(req, backendPort))) {
    kirimJson(res, 401, { error: 'PERLU_MASUK' });
    return;
  }

  const sub = url.pathname.slice(INBOX_API_PREFIX.length);
  if (sub === 'ringkasan') {
    const [freelance, memoriUsulan, daftarTugas, briefing] = await Promise.all([
      bacaFreelanceHarian(freelanceLaporanPath),
      bacaUsulanMemoriMenunggu(vaultDir),
      bacaDaftarTugas(vaultDir),
      bacaBriefingHarian(vaultDir),
    ]);
    const aktifTugas = daftarTugas.filter((t) => !t.selesai);
    const payload: RingkasanInbox = {
      ok: true,
      waktuDiambil: Date.now(),
      freelance,
      memoriUsulan,
      tugasAktif: {
        jumlah: aktifTugas.length,
        contoh: aktifTugas.slice(0, 3).map((t) => ({ id: t.id, judul: t.judul, prioritas: t.prioritas })),
      },
      briefing,
    };
    kirimJson(res, 200, payload);
    return;
  }

  kirimJson(res, 404, { error: 'TIDAK_DITEMUKAN' });
}

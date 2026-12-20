/**
 * Layanan Pusat Otomatisasi & Jadwal Sorbit (`/otomatisasi-api/*`).
 *
 * Menampilkan status otomatisasi latar belakang Sorbit (Pindai Freelance,
 * Auto-Distill Memori, Cek Balasan Bid, Status Layanan VPS) dan menyediakan
 * tombol "Jalankan Sekarang" hanya untuk daftar skrip tetap (allowlist ketat).
 *
 * Wajib sesi login Sorbit (`sudahMasuk`).
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { sudahMasuk } from './cadangan.js';

const execFileAsync = promisify(execFile);

export const OTOMATISASI_API_PREFIX = '/otomatisasi-api/';

export type OtomatisasiId = 'pindai-freelance' | 'auto-distill' | 'cek-proyek' | 'briefing-pagi' | 'watchdog' | 'status-vps';

export type ItemOtomatisasi = {
  id: OtomatisasiId;
  nama: string;
  deskripsi: string;
  jadwal: string;
  tersedia: boolean;
  status: 'siap' | 'perlu-tinjau' | 'belum-pernah';
  terakhirJalan: string | null;
  ringkasan: string;
  tautan?: string;
};

export type StatusLayananRingkas = {
  nama: string;
  unit: string;
  aktif: boolean;
  status: string;
};

export type DaftarOtomatisasiPayload = {
  ok: true;
  waktuDiambil: number;
  otomatisasi: ItemOtomatisasi[];
  layanan: StatusLayananRingkas[];
};

export type HasilJalankanOtomatisasi = {
  ok: boolean;
  id: OtomatisasiId;
  durasiMs: number;
  keluaran: string;
  galat?: string;
};

export type RunnerOtomatisasi = (
  id: OtomatisasiId,
  scriptPath: string,
  timeoutMs: number
) => Promise<{ ok: boolean; stdout: string; stderr: string }>;

export type OtomatisasiOptions = {
  homeDir?: string;
  vaultDir: string;
  runner?: RunnerOtomatisasi;
  cekLayanan?: () => Promise<StatusLayananRingkas[]>;
};

const ALLOWLIST_CONFIG: Record<
  OtomatisasiId,
  {
    nama: string;
    deskripsi: string;
    jadwal: string;
    scriptRel: string;
    timeoutMs: number;
    tautan?: string;
  }
> = {
  'pindai-freelance': {
    nama: 'Pindai Proyek Freelance',
    deskripsi: 'Memindai proyek cocok dan memilih 1–3 kandidat terbaik untuk ditinjau Bos.',
    jadwal: 'Setiap pagi 08:00 WIB',
    scriptRel: path.join('proyek', 'Freelance', 'scripts', 'pindai-proyek-harian.py'),
    timeoutMs: 60_000,
    tautan: '/guid',
  },
  'auto-distill': {
    nama: 'Saring Memori Otomatis',
    deskripsi: 'Menyaring catatan dan perubahan proyek menjadi usulan memori baru.',
    jadwal: 'Setiap malam 21:30 WIB',
    scriptRel: path.join('.hermes', 'scripts', 'sorbit-auto-distill.py'),
    timeoutMs: 45_000,
    tautan: '/catatan',
  },
  'cek-proyek': {
    nama: 'Cek Balasan Bid Klien',
    deskripsi: 'Memeriksa balasan atau pesan baru pada bid aktif di Projects.co.id.',
    jadwal: 'Harian / manual',
    scriptRel: path.join('.hermes', 'scripts', 'sorbit-cek-proyek'),
    timeoutMs: 45_000,
  },
  'briefing-pagi': {
    nama: 'Briefing Pagi Otomatis',
    deskripsi: 'Merangkum tugas fokus, kandidat freelance, memori baru, & kesehatan VPS ke Beranda dan notifikasi.',
    jadwal: 'Setiap pagi 07:30 WIB',
    scriptRel: path.join('.hermes', 'scripts', 'sorbit-briefing-pagi.py'),
    timeoutMs: 25_000,
    tautan: '/guid',
  },
  watchdog: {
    nama: 'Penjaga Kesehatan VPS (Watchdog)',
    deskripsi: 'Memantau layanan inti, pemakaian disk, dan RAM tiap 10 menit lalu mengirim peringatan jika bermasalah.',
    jadwal: 'Setiap 10 menit',
    scriptRel: path.join('.hermes', 'scripts', 'sorbit-watchdog.py'),
    timeoutMs: 15_000,
    tautan: '/settings/system',
  },
  'status-vps': {
    nama: 'Segarkan Status VPS',
    deskripsi: 'Memperbarui laporan kesehatan layanan Sorbit, Brankas, dan Peramban.',
    jadwal: 'Berkala / manual',
    scriptRel: path.join('.hermes', 'scripts', 'sorbit-status'),
    timeoutMs: 15_000,
    tautan: '/settings/system',
  },
};

const DAFTAR_LAYANAN: Array<{ nama: string; unit: string }> = [
  { nama: 'Sorbit Web', unit: 'sorbit-web.service' },
  { nama: 'Sorbit Unduh', unit: 'sorbit-unduh.service' },
  { nama: 'Peramban', unit: 'sorbit-browser.service' },
  { nama: 'Brankas', unit: 'brankas.service' },
];

function isOtomatisasiId(value: unknown): value is OtomatisasiId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ALLOWLIST_CONFIG, value);
}

function kirimJson(res: ServerResponse, kode: number, data: unknown): void {
  res.writeHead(kode, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

async function bacaJsonBody(req: IncomingMessage, maxBytes = 8192): Promise<Record<string, unknown> | null> {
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

async function berkasAda(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function formatWaktuWib(ms: number): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms)) + ' WIB';
  } catch {
    return new Date(ms).toISOString();
  }
}

async function cekLayananDefault(): Promise<StatusLayananRingkas[]> {
  return Promise.all(
    DAFTAR_LAYANAN.map(async ({ nama, unit }) => {
      try {
        const { stdout } = await execFileAsync('systemctl', ['--user', 'is-active', unit], {
          timeout: 3000,
          maxBuffer: 4096,
        });
        const status = (stdout || '').trim() || 'unknown';
        return { nama, unit, aktif: status === 'active' || status === 'activating', status };
      } catch (err) {
        const stdout = (err as { stdout?: string } | null)?.stdout;
        const status = typeof stdout === 'string' && stdout.trim() ? stdout.trim() : 'inactive';
        return { nama, unit, aktif: false, status };
      }
    })
  );
}

async function defaultRunner(
  _id: OtomatisasiId,
  scriptPath: string,
  timeoutMs: number
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync('python3', [scriptPath], {
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
      env: { ...process.env, HOME: os.homedir(), PYTHONUNBUFFERED: '1' },
    });
    return { ok: true, stdout: stdout ?? '', stderr: stderr ?? '' };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string } | null;
    return {
      ok: false,
      stdout: typeof e?.stdout === 'string' ? e.stdout : '',
      stderr: typeof e?.stderr === 'string' && e.stderr.trim() ? e.stderr : (e?.message ?? 'Gagal menjalankan skrip'),
    };
  }
}

async function bacaStatusItem(
  id: OtomatisasiId,
  homeDir: string,
  vaultDir: string
): Promise<ItemOtomatisasi> {
  const cfg = ALLOWLIST_CONFIG[id];
  const scriptPath = path.join(homeDir, cfg.scriptRel);
  const tersedia = await berkasAda(scriptPath);

  if (id === 'pindai-freelance') {
    const laporanPath = path.join(homeDir, 'proyek', 'Freelance', 'laporan', 'kandidat-harian.json');
    try {
      const raw = await fs.readFile(laporanPath, 'utf8');
      const data = JSON.parse(raw) as {
        waktu_wib?: string;
        total_ditemukan?: number;
        pilihan?: unknown[];
        cek_bid?: { ringkasan?: string };
      };
      const pilihanCount = Array.isArray(data.pilihan) ? data.pilihan.length : 0;
      const total = typeof data.total_ditemukan === 'number' ? data.total_ditemukan : pilihanCount;
      const ringkasanBid = typeof data.cek_bid?.ringkasan === 'string' ? data.cek_bid.ringkasan.trim() : '';
      const adaBalasan = /ADA PERUBAHAN|pesan baru/i.test(ringkasanBid);
      return {
        id,
        nama: cfg.nama,
        deskripsi: cfg.deskripsi,
        jadwal: cfg.jadwal,
        tersedia,
        status: adaBalasan || pilihanCount > 0 ? 'perlu-tinjau' : 'siap',
        terakhirJalan: typeof data.waktu_wib === 'string' ? data.waktu_wib : null,
        ringkasan: adaBalasan
          ? `Ada balasan bid baru · ${pilihanCount} kandidat terpilih (dari ${total} temuan)`
          : pilihanCount > 0
            ? `${pilihanCount} kandidat pilihan siap ditinjau (dari ${total} temuan)`
            : `Terakhir memindai ${total} proyek, belum ada kandidat baru.`,
        tautan: cfg.tautan,
      };
    } catch {
      return {
        id,
        nama: cfg.nama,
        deskripsi: cfg.deskripsi,
        jadwal: cfg.jadwal,
        tersedia,
        status: 'belum-pernah',
        terakhirJalan: null,
        ringkasan: 'Belum ada laporan pemindaian tersimpan.',
        tautan: cfg.tautan,
      };
    }
  }

  if (id === 'auto-distill') {
    const usulanPath = path.join(vaultDir, '90-Sistem', 'Usulan-Memori.json');
    try {
      const raw = await fs.readFile(usulanPath, 'utf8');
      const data = JSON.parse(raw) as {
        terakhirDiperbarui?: string;
        usulan?: Array<{ status?: string }>;
      };
      const daftar = Array.isArray(data.usulan) ? data.usulan : [];
      const menunggu = daftar.filter((u) => u?.status === 'menunggu').length;
      const disetujui = daftar.filter((u) => u?.status === 'disetujui').length;
      const st = await fs.stat(usulanPath);
      const terakhir =
        typeof data.terakhirDiperbarui === 'string' && data.terakhirDiperbarui
          ? formatWaktuWib(Date.parse(data.terakhirDiperbarui) || st.mtimeMs)
          : formatWaktuWib(st.mtimeMs);
      return {
        id,
        nama: cfg.nama,
        deskripsi: cfg.deskripsi,
        jadwal: cfg.jadwal,
        tersedia,
        status: menunggu > 0 ? 'perlu-tinjau' : 'siap',
        terakhirJalan: terakhir,
        ringkasan:
          menunggu > 0
            ? `${menunggu} usulan memori menunggu persetujuan Bos (${disetujui} sudah disetujui).`
            : `Semua bersih (${disetujui} memori sudah disetujui).`,
        tautan: cfg.tautan,
      };
    } catch {
      return {
        id,
        nama: cfg.nama,
        deskripsi: cfg.deskripsi,
        jadwal: cfg.jadwal,
        tersedia,
        status: 'belum-pernah',
        terakhirJalan: null,
        ringkasan: 'Belum pernah menyaring usulan memori.',
        tautan: cfg.tautan,
      };
    }
  }

  if (id === 'cek-proyek') {
    const snapPath = path.join(homeDir, '.sorbit', 'cek-proyek.json');
    try {
      const [raw, st] = await Promise.all([fs.readFile(snapPath, 'utf8'), fs.stat(snapPath)]);
      const data = JSON.parse(raw) as Record<string, unknown>;
      const jumlahBid = Array.isArray(data.bids)
        ? data.bids.length
        : typeof data === 'object' && data
          ? Object.keys(data).length
          : 0;
      return {
        id,
        nama: cfg.nama,
        deskripsi: cfg.deskripsi,
        jadwal: cfg.jadwal,
        tersedia,
        status: 'siap',
        terakhirJalan: formatWaktuWib(st.mtimeMs),
        ringkasan: jumlahBid > 0 ? `Snapshot aktif memantau ${jumlahBid} entri bid.` : 'Snapshot pengecekan bid aktif.',
      };
    } catch {
      return {
        id,
        nama: cfg.nama,
        deskripsi: cfg.deskripsi,
        jadwal: cfg.jadwal,
        tersedia,
        status: 'belum-pernah',
        terakhirJalan: null,
        ringkasan: 'Belum ada snapshot pengecekan bid.',
      };
    }
  }

  if (id === 'briefing-pagi') {
    const briefingPath = path.join(vaultDir, '90-Sistem', 'Briefing-Harian.json');
    try {
      const raw = await fs.readFile(briefingPath, 'utf8');
      const data = JSON.parse(raw) as { waktuWib?: string; ringkasan?: string };
      return {
        id,
        nama: cfg.nama,
        deskripsi: cfg.deskripsi,
        jadwal: cfg.jadwal,
        tersedia,
        status: 'siap',
        terakhirJalan: typeof data.waktuWib === 'string' ? data.waktuWib : null,
        ringkasan: typeof data.ringkasan === 'string' && data.ringkasan ? data.ringkasan : 'Briefing pagi siap dibaca.',
        tautan: cfg.tautan,
      };
    } catch {
      return {
        id,
        nama: cfg.nama,
        deskripsi: cfg.deskripsi,
        jadwal: cfg.jadwal,
        tersedia,
        status: 'belum-pernah',
        terakhirJalan: null,
        ringkasan: 'Belum ada briefing harian tersimpan.',
        tautan: cfg.tautan,
      };
    }
  }

  if (id === 'watchdog') {
    const watchdogPath = path.join(homeDir, '.sorbit', 'watchdog.json');
    try {
      const raw = await fs.readFile(watchdogPath, 'utf8');
      const data = JSON.parse(raw) as { waktuWib?: string; sehat?: boolean; ringkasan?: string };
      return {
        id,
        nama: cfg.nama,
        deskripsi: cfg.deskripsi,
        jadwal: cfg.jadwal,
        tersedia,
        status: data.sehat === false ? 'perlu-tinjau' : 'siap',
        terakhirJalan: typeof data.waktuWib === 'string' ? data.waktuWib : null,
        ringkasan: typeof data.ringkasan === 'string' && data.ringkasan ? data.ringkasan : 'VPS terpantau sehat.',
        tautan: cfg.tautan,
      };
    } catch {
      return {
        id,
        nama: cfg.nama,
        deskripsi: cfg.deskripsi,
        jadwal: cfg.jadwal,
        tersedia,
        status: 'belum-pernah',
        terakhirJalan: null,
        ringkasan: 'Belum ada pemeriksaan watchdog tersimpan.',
        tautan: cfg.tautan,
      };
    }
  }

  // status-vps
  const statusVpsPath = path.join(homeDir, 'proyek', 'sorbit', 'out', 'renderer', 'status-vps.json');
  try {
    const st = await fs.stat(statusVpsPath);
    return {
      id,
      nama: cfg.nama,
      deskripsi: cfg.deskripsi,
      jadwal: cfg.jadwal,
      tersedia,
      status: 'siap',
      terakhirJalan: formatWaktuWib(st.mtimeMs),
      ringkasan: 'Laporan kesehatan layanan VPS siap dibaca di Pengaturan Sistem.',
      tautan: cfg.tautan,
    };
  } catch {
    return {
      id,
      nama: cfg.nama,
      deskripsi: cfg.deskripsi,
      jadwal: cfg.jadwal,
      tersedia,
      status: 'belum-pernah',
      terakhirJalan: null,
      ringkasan: 'Belum ada snapshot status VPS.',
      tautan: cfg.tautan,
    };
  }
}

export async function layaniOtomatisasiApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  backendPort: number,
  opts: OtomatisasiOptions
): Promise<void> {
  if (!(await sudahMasuk(req, backendPort))) {
    kirimJson(res, 401, { error: 'PERLU_MASUK' });
    return;
  }

  const homeDir = opts.homeDir ?? os.homedir();
  const sub = url.pathname.slice(OTOMATISASI_API_PREFIX.length);

  if (req.method === 'GET' && sub === 'daftar') {
    const ids: OtomatisasiId[] = ['pindai-freelance', 'auto-distill', 'cek-proyek', 'briefing-pagi', 'watchdog', 'status-vps'];
    const [otomatisasi, layanan] = await Promise.all([
      Promise.all(ids.map((id) => bacaStatusItem(id, homeDir, opts.vaultDir))),
      (opts.cekLayanan ?? cekLayananDefault)(),
    ]);
    const payload: DaftarOtomatisasiPayload = {
      ok: true,
      waktuDiambil: Date.now(),
      otomatisasi,
      layanan,
    };
    kirimJson(res, 200, payload);
    return;
  }

  if (req.method === 'POST' && sub === 'jalankan') {
    const body = await bacaJsonBody(req);
    const id = body?.id;
    if (!isOtomatisasiId(id)) {
      kirimJson(res, 400, { error: 'OTOMATISASI_TIDAK_DIKENAL' });
      return;
    }

    const cfg = ALLOWLIST_CONFIG[id];
    const scriptPath = path.join(homeDir, cfg.scriptRel);
    if (!(await berkasAda(scriptPath))) {
      kirimJson(res, 404, { error: 'SKRIP_TIDAK_DITEMUKAN', id });
      return;
    }

    const mulai = Date.now();
    const runner = opts.runner ?? defaultRunner;
    const hasil = await runner(id, scriptPath, cfg.timeoutMs);
    const durasiMs = Date.now() - mulai;
    const ringkasOut = (hasil.stdout || '').trim().slice(0, 1200);
    const ringkasErr = (hasil.stderr || '').trim().slice(0, 600);

    const payload: HasilJalankanOtomatisasi = {
      ok: hasil.ok,
      id,
      durasiMs,
      keluaran: ringkasOut || (hasil.ok ? 'Selesai tanpa keluaran teks.' : ''),
      ...(hasil.ok ? {} : { galat: ringkasErr || 'Gagal menjalankan otomatisasi.' }),
    };
    kirimJson(res, hasil.ok ? 200 : 500, payload);
    return;
  }

  kirimJson(res, 404, { error: 'TIDAK_DITEMUKAN' });
}

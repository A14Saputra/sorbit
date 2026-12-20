/**
 * Layanan Notifikasi Proaktif Sorbit (`/notifikasi-api/*`).
 *
 * Mengirim notifikasi ke Telegram Bot dan/atau Webhook HTTPS ketika agen selesai
 * mengerjakan tugas panjang atau saat ringkasan harian (Freelance / Auto-Distill)
 * siap — sehingga HP Bos tetap berbunyi walau tab Sorbit ditutup.
 *
 * Semua endpoint HTTP wajib terautentikasi (`sudahMasuk`).
 */

import fs from 'node:fs/promises';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { sudahMasuk } from './cadangan.js';

export const NOTIFIKASI_API_PREFIX = '/notifikasi-api/';
const MAX_BODY_BYTES = 32 * 1024;
const CONFIG_FILE = 'notifikasi-sorbit.json';
const QUEUE_FILE = 'notifikasi-antrean.json';
const MAX_QUEUE_ITEMS = 50;

export type ItemAntreanNotifikasi = {
  id: number;
  judul: string;
  pesan: string;
  rute?: string;
  dibuatPada: number;
};

export type KonfigNotifikasi = {
  aktif: boolean;
  telegramToken: string;
  telegramChatId: string;
  webhookUrl: string;
  kirimSaatSelesai: boolean;
  kirimRingkasanPagi: boolean;
  terakhirKirim?: number;
  terakhirStatus?: string;
};

const DEFAULT_KONFIG: KonfigNotifikasi = {
  aktif: false,
  telegramToken: '',
  telegramChatId: '',
  webhookUrl: '',
  kirimSaatSelesai: true,
  kirimRingkasanPagi: true,
};

function kirimJson(res: ServerResponse, kode: number, data: unknown): void {
  res.writeHead(kode, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

function bacaBadan(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('TERLALU_BESAR'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function maskToken(token: string): string {
  if (!token) return '';
  if (token.length <= 10) return '••••';
  return `${token.slice(0, 5)}••••${token.slice(-4)}`;
}

/** Validasi URL webhook: hanya HTTPS publik (cegah SSRF ke localhost / jaringan privat). */
export function validasiWebhookUrl(raw: string): boolean {
  if (!raw) return true;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function bacaKonfigNotifikasi(dataDir: string): Promise<KonfigNotifikasi> {
  try {
    const raw = await fs.readFile(path.join(dataDir, CONFIG_FILE), 'utf8');
    const parsed = JSON.parse(raw) as Partial<KonfigNotifikasi>;
    return {
      ...DEFAULT_KONFIG,
      ...parsed,
      aktif: Boolean(parsed.aktif),
      telegramToken: typeof parsed.telegramToken === 'string' ? parsed.telegramToken : '',
      telegramChatId: typeof parsed.telegramChatId === 'string' ? parsed.telegramChatId : '',
      webhookUrl: typeof parsed.webhookUrl === 'string' ? parsed.webhookUrl : '',
      kirimSaatSelesai: parsed.kirimSaatSelesai !== false,
      kirimRingkasanPagi: parsed.kirimRingkasanPagi !== false,
    };
  } catch {
    return { ...DEFAULT_KONFIG };
  }
}

export async function simpanKonfigNotifikasi(dataDir: string, konfig: KonfigNotifikasi): Promise<void> {
  await fs.mkdir(dataDir, { recursive: true });
  const target = path.join(dataDir, CONFIG_FILE);
  await fs.writeFile(target, JSON.stringify(konfig, null, 2), { mode: 0o600 });
}

export async function bacaAntreanNotifikasi(dataDir: string): Promise<ItemAntreanNotifikasi[]> {
  try {
    const raw = await fs.readFile(path.join(dataDir, QUEUE_FILE), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ItemAntreanNotifikasi =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as ItemAntreanNotifikasi).id === 'number' &&
        typeof (item as ItemAntreanNotifikasi).judul === 'string' &&
        typeof (item as ItemAntreanNotifikasi).pesan === 'string'
    );
  } catch {
    return [];
  }
}

export async function tambahAntreanNotifikasi(
  dataDir: string,
  masukan: { judul: string; pesan: string; rute?: string }
): Promise<ItemAntreanNotifikasi> {
  await fs.mkdir(dataDir, { recursive: true });
  const lama = await bacaAntreanNotifikasi(dataDir);
  const lastId = lama.length > 0 ? lama[lama.length - 1].id : 0;
  const sekarang = Date.now();
  const baru: ItemAntreanNotifikasi = {
    id: Math.max(sekarang, lastId + 1),
    judul: masukan.judul.slice(0, 120),
    pesan: masukan.pesan.slice(0, 600),
    ...(masukan.rute ? { rute: masukan.rute.slice(0, 240) } : {}),
    dibuatPada: sekarang,
  };
  const berikutnya = [...lama, baru].slice(-MAX_QUEUE_ITEMS);
  await fs.writeFile(path.join(dataDir, QUEUE_FILE), JSON.stringify(berikutnya, null, 2), { mode: 0o600 });
  return baru;
}

export async function kirimNotifikasiEksternal(
  konfig: KonfigNotifikasi,
  judul: string,
  pesan: string,
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; kanal: string[]; galat?: string }> {
  const kanal: string[] = [];
  const galatList: string[] = [];
  const teksGabung = judul ? `${judul}\n${pesan}` : pesan;

  if (konfig.telegramToken && konfig.telegramChatId) {
    try {
      const resp = await fetchFn(`https://api.telegram.org/bot${konfig.telegramToken}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: konfig.telegramChatId,
          text: teksGabung.slice(0, 3800),
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (resp.ok) {
        kanal.push('telegram');
      } else {
        galatList.push(`Telegram HTTP ${resp.status}`);
      }
    } catch (e) {
      galatList.push(`Telegram: ${e instanceof Error ? e.message : 'gagal'}`);
    }
  }

  if (konfig.webhookUrl && validasiWebhookUrl(konfig.webhookUrl)) {
    try {
      const resp = await fetchFn(konfig.webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          source: 'sorbit',
          title: judul,
          message: pesan,
          content: teksGabung.slice(0, 1900),
          timestamp: Date.now(),
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (resp.ok) {
        kanal.push('webhook');
      } else {
        galatList.push(`Webhook HTTP ${resp.status}`);
      }
    } catch (e) {
      galatList.push(`Webhook: ${e instanceof Error ? e.message : 'gagal'}`);
    }
  }

  if (kanal.length === 0 && galatList.length === 0) {
    return { ok: false, kanal: [], galat: 'Belum ada kanal Telegram atau Webhook yang diisi.' };
  }
  return {
    ok: kanal.length > 0,
    kanal,
    galat: galatList.length > 0 ? galatList.join('; ') : undefined,
  };
}

export async function layaniNotifikasiApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  backendPort: number,
  dataDir: string,
  fetchFn: typeof fetch = fetch
): Promise<void> {
  if (!(await sudahMasuk(req, backendPort))) {
    kirimJson(res, 401, { error: 'PERLU_MASUK' });
    return;
  }

  const sub = url.pathname.slice(NOTIFIKASI_API_PREFIX.length);

  if (req.method === 'GET' && sub === 'status') {
    const konfig = await bacaKonfigNotifikasi(dataDir);
    kirimJson(res, 200, {
      ok: true,
      aktif: konfig.aktif,
      adaTelegram: Boolean(konfig.telegramToken && konfig.telegramChatId),
      tokenMask: maskToken(konfig.telegramToken),
      telegramChatId: konfig.telegramChatId,
      webhookUrl: konfig.webhookUrl,
      kirimSaatSelesai: konfig.kirimSaatSelesai,
      kirimRingkasanPagi: konfig.kirimRingkasanPagi,
      terakhirKirim: konfig.terakhirKirim ?? null,
      terakhirStatus: konfig.terakhirStatus ?? null,
    });
    return;
  }

  if (req.method === 'POST' && sub === 'simpan') {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(await bacaBadan(req)) as Record<string, unknown>;
    } catch {
      kirimJson(res, 400, { error: 'JSON_TIDAK_VALID' });
      return;
    }

    const lama = await bacaKonfigNotifikasi(dataDir);
    const webhookBaru = typeof body.webhookUrl === 'string' ? body.webhookUrl.trim() : lama.webhookUrl;
    if (webhookBaru && !validasiWebhookUrl(webhookBaru)) {
      kirimJson(res, 400, { error: 'WEBHOOK_HARUS_HTTPS_PUBLIK' });
      return;
    }

    const tokenInput = typeof body.telegramToken === 'string' ? body.telegramToken.trim() : '';
    const hapusToken = body.hapusToken === true;
    const next: KonfigNotifikasi = {
      aktif: typeof body.aktif === 'boolean' ? body.aktif : lama.aktif,
      telegramToken: hapusToken ? '' : tokenInput || lama.telegramToken,
      telegramChatId:
        typeof body.telegramChatId === 'string' ? body.telegramChatId.trim() : lama.telegramChatId,
      webhookUrl: webhookBaru,
      kirimSaatSelesai:
        typeof body.kirimSaatSelesai === 'boolean' ? body.kirimSaatSelesai : lama.kirimSaatSelesai,
      kirimRingkasanPagi:
        typeof body.kirimRingkasanPagi === 'boolean' ? body.kirimRingkasanPagi : lama.kirimRingkasanPagi,
      terakhirKirim: lama.terakhirKirim,
      terakhirStatus: lama.terakhirStatus,
    };

    await simpanKonfigNotifikasi(dataDir, next);
    kirimJson(res, 200, {
      ok: true,
      aktif: next.aktif,
      adaTelegram: Boolean(next.telegramToken && next.telegramChatId),
      tokenMask: maskToken(next.telegramToken),
    });
    return;
  }

  if (req.method === 'GET' && sub === 'antrean') {
    const sinceParam = Number(url.searchParams.get('since') || '0');
    const since = Number.isFinite(sinceParam) && sinceParam > 0 ? sinceParam : 0;
    const semua = await bacaAntreanNotifikasi(dataDir);
    const latestId = semua.length > 0 ? semua[semua.length - 1].id : 0;
    const items = since > 0 ? semua.filter((item) => item.id > since) : semua.slice(-10);
    kirimJson(res, 200, { ok: true, latestId, items });
    return;
  }

  if (req.method === 'POST' && sub === 'kirim') {
    let body: { judul?: string; pesan?: string; rute?: string; uji?: boolean; hanyaAntrean?: boolean };
    try {
      body = JSON.parse(await bacaBadan(req)) as {
        judul?: string;
        pesan?: string;
        rute?: string;
        uji?: boolean;
        hanyaAntrean?: boolean;
      };
    } catch {
      kirimJson(res, 400, { error: 'JSON_TIDAK_VALID' });
      return;
    }

    const judul = (body.judul || 'Sorbit').slice(0, 120);
    const pesan = (body.pesan || 'Ada kabar baru dari agen Sorbit.').slice(0, 2000);
    const rute = typeof body.rute === 'string' && body.rute.startsWith('/') ? body.rute.slice(0, 240) : undefined;

    // Selalu simpan ke antrean lokal agar APK Android menerima notifikasi walau Telegram tidak aktif.
    const tercatat = await tambahAntreanNotifikasi(dataDir, { judul, pesan, rute });

    if (body.hanyaAntrean) {
      kirimJson(res, 200, { ok: true, antreanId: tercatat.id });
      return;
    }

    const konfig = await bacaKonfigNotifikasi(dataDir);
    if (!body.uji && (!konfig.aktif || !konfig.kirimSaatSelesai)) {
      kirimJson(res, 200, { ok: true, dilewati: true, antreanId: tercatat.id });
      return;
    }

    const hasil = await kirimNotifikasiEksternal(konfig, judul, pesan, fetchFn);

    konfig.terakhirKirim = Date.now();
    konfig.terakhirStatus = hasil.ok ? `Terkirim (${hasil.kanal.join(', ')})` : hasil.galat || 'Gagal';
    await simpanKonfigNotifikasi(dataDir, konfig);

    kirimJson(res, hasil.ok ? 200 : 400, { ...hasil, antreanId: tercatat.id });
    return;
  }

  kirimJson(res, 404, { error: 'TIDAK_DITEMUKAN' });
}

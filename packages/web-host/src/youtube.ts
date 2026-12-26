/**
 * Layanan Analisis & Bedah Video YouTube Resmi via Google Gemini API (`/youtube-api/*`).
 *
 * 100% resmi & aman:
 * - Validasi ketat URL YouTube (anti-SSRF; hanya host youtube.com / youtu.be + videoId 11 karakter).
 * - Metadata cepat lewat endpoint resmi `youtube.com/oembed`.
 * - Analisis video/audio/layar lewat Google Gemini API resmi (`fileData.fileUri`) memakai
 *   kunci API milik Bos yang tersimpan terenkripsi AES-256-GCM (`sorbit:v1:`) di `sorbit.db`.
 * - Riwayat & cache lokal disimpan atomik (`0600`) di `<dataDir>/youtube-riwayat.json`.
 * - Semua endpoint HTTP wajib terautentikasi (`sudahMasuk`).
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import {
  decryptProviderSecret,
  encryptProviderSecret,
  ensureCoreFase1Schema,
  openSorbitDb,
  resolveActiveDbPath,
} from '@sorbit/core';
import { sudahMasuk } from './cadangan.js';

export const YOUTUBE_API_PREFIX = '/youtube-api/';

const RIWAYAT_FILE = 'youtube-riwayat.json';
const MAX_RIWAYAT = 50;
const MAX_BODY_BYTES = 64 * 1024;
const GEMINI_TIMEOUT_MS = 120_000;
const DEFAULT_MODEL = 'gemini-2.5-flash';

export const YOUTUBE_ALLOWED_MODELS = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Cepat & Gratis)', cepat: true },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Analisis Mendalam)', cepat: false },
] as const;

export type YoutubeAnalysisMode = 'ringkas' | 'tutorial' | 'transkrip' | 'tanya';

export interface ParsedYouTubeUrl {
  videoId: string;
  canonicalUrl: string;
}

export interface YouTubeVideoInfo {
  videoId: string;
  canonicalUrl: string;
  title: string;
  authorName: string;
  authorUrl: string;
  thumbnailUrl: string;
}

export interface YouTubeHistoryEntry {
  id: string;
  videoId: string;
  canonicalUrl: string;
  title: string;
  authorName: string;
  thumbnailUrl: string;
  mode: YoutubeAnalysisMode;
  pertanyaan: string;
  model: string;
  hasil: string;
  createdAt: number;
}

export interface GeminiKeyStatus {
  siap: boolean;
  sumber: 'provider' | 'env' | 'none';
  maskedKey: string;
  perluSimpanUlang: boolean;
}

const VALID_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtu.be']);
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const ALLOWED_MODEL_IDS = new Set<string>(YOUTUBE_ALLOWED_MODELS.map((m) => m.id));
const ALLOWED_MODES = new Set<YoutubeAnalysisMode>(['ringkas', 'tutorial', 'transkrip', 'tanya']);

/** Validasi ketat dan normalisasi URL YouTube publik ke format kanonik `watch?v=<id>`. */
export function parseYouTubeUrl(raw: string): ParsedYouTubeUrl | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!VALID_HOSTS.has(host)) return null;

  let videoId = '';
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
  } else {
    const segs = parsed.pathname.replace(/^\/+/, '').split('/').filter(Boolean);
    if (segs[0] === 'watch') {
      videoId = parsed.searchParams.get('v') ?? '';
    } else if (segs[0] === 'shorts' || segs[0] === 'live' || segs[0] === 'embed' || segs[0] === 'v') {
      videoId = segs[1] ?? '';
    }
  }

  if (!VIDEO_ID_RE.test(videoId)) return null;
  return {
    videoId,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

function maskKey(plain: string): string {
  if (!plain) return '';
  if (plain.length <= 8) return '••••';
  return `${plain.slice(0, 4)}••••${plain.slice(-4)}`;
}

/** Membaca status kunci Gemini aktif dari `sorbit.db` (terenkripsi `sorbit:v1:`) atau env. */
export function cekStatusKunciGemini(dataDir: string): { status: GeminiKeyStatus; plainKey: string } {
  const dbPath = resolveActiveDbPath(dataDir);
  let legacyDetected = false;

  try {
    const db = openSorbitDb(dbPath, { readonly: true });
    try {
      const rows = db
        .prepare(
          "SELECT id, api_key_encrypted FROM providers WHERE lower(platform) IN ('gemini','google') ORDER BY updated_at DESC"
        )
        .all<{ id: string; api_key_encrypted: string | null }>();
      for (const row of rows) {
        const stored = row.api_key_encrypted ?? '';
        if (!stored) continue;
        if (stored.startsWith('sorbit:v1:')) {
          const dec = decryptProviderSecret(stored, dataDir);
          if (dec.trim()) {
            return {
              plainKey: dec.trim(),
              status: { siap: true, sumber: 'provider', maskedKey: maskKey(dec.trim()), perluSimpanUlang: false },
            };
          }
        } else {
          legacyDetected = true;
        }
      }
    } finally {
      db.close();
    }
  } catch {
    // fallback ke env
  }

  const envKey = (process.env.SORBIT_GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim();
  if (envKey) {
    return {
      plainKey: envKey,
      status: { siap: true, sumber: 'env', maskedKey: maskKey(envKey), perluSimpanUlang: false },
    };
  }

  return {
    plainKey: '',
    status: { siap: false, sumber: 'none', maskedKey: '', perluSimpanUlang: legacyDetected },
  };
}

/** Memverifikasi kunci Gemini ke API resmi Google lalu menyimpannya terenkripsi `sorbit:v1:` ke `sorbit.db`. */
export async function simpanKunciGemini(
  dataDir: string,
  plainKeyRaw: string,
  fetchFn: typeof fetch = fetch
): Promise<GeminiKeyStatus> {
  const plainKey = plainKeyRaw.trim();
  if (plainKey.length < 20) {
    throw new Error('Kunci API Gemini terlalu pendek. Salin kunci lengkap dari Google AI Studio.');
  }

  // Verifikasi ringan via header x-goog-api-key (tidak pernah lewat query string!)
  const probe = await fetchFn('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
    method: 'GET',
    headers: { 'x-goog-api-key': plainKey },
    signal: AbortSignal.timeout(15_000),
  });
  if (!probe.ok) {
    if (probe.status === 400 || probe.status === 401 || probe.status === 403) {
      throw new Error('Kunci API Gemini ditolak oleh Google (pastikan salinan kunci benar dan aktif).');
    }
    throw new Error(`Gagal memverifikasi kunci ke Google AI Studio (HTTP ${probe.status}).`);
  }

  const encrypted = encryptProviderSecret(plainKey, dataDir);
  const dbPath = resolveActiveDbPath(dataDir);
  const db = openSorbitDb(dbPath, { readonly: false, create: true });
  try {
    ensureCoreFase1Schema(db);
    const now = Date.now();
    const existing = db
      .prepare("SELECT id FROM providers WHERE lower(platform) IN ('gemini','google') ORDER BY updated_at DESC LIMIT 1")
      .get<{ id: string }>();
    if (existing) {
      db.prepare('UPDATE providers SET api_key_encrypted = ?, updated_at = ? WHERE id = ?').run(
        encrypted,
        now,
        existing.id
      );
    } else {
      const id = `prov_${crypto.randomUUID()}`;
      db.prepare(
        `INSERT INTO providers (id, user_id, name, platform, base_url, api_key_encrypted, models, enabled, created_at, updated_at)
         VALUES (?, 'system_default_user', 'Gemini', 'gemini', 'https://generativelanguage.googleapis.com', ?, '["gemini-2.5-flash","gemini-2.5-pro"]', 1, ?, ?)`
      ).run(id, encrypted, now, now);
    }
  } finally {
    db.close();
  }

  return { siap: true, sumber: 'provider', maskedKey: maskKey(plainKey), perluSimpanUlang: false };
}

/** Mengambil metadata publik video lewat endpoint resmi YouTube oEmbed. */
export async function ambilInfoYouTube(
  rawUrl: string,
  fetchFn: typeof fetch = fetch
): Promise<YouTubeVideoInfo> {
  const parsed = parseYouTubeUrl(rawUrl);
  if (!parsed) {
    throw new Error('Tautan YouTube tidak valid. Contoh: https://youtu.be/... atau https://www.youtube.com/watch?v=...');
  }

  const fallback: YouTubeVideoInfo = {
    videoId: parsed.videoId,
    canonicalUrl: parsed.canonicalUrl,
    title: `Video YouTube (${parsed.videoId})`,
    authorName: 'YouTube',
    authorUrl: 'https://www.youtube.com',
    thumbnailUrl: `https://i.ytimg.com/vi/${parsed.videoId}/hqdefault.jpg`,
  };

  try {
    const res = await fetchFn(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.canonicalUrl)}&format=json`,
      { method: 'GET', signal: AbortSignal.timeout(10_000) }
    );
    if (!res.ok) return fallback;
    const json = (await res.json()) as {
      title?: string;
      author_name?: string;
      author_url?: string;
      thumbnail_url?: string;
    };
    return {
      videoId: parsed.videoId,
      canonicalUrl: parsed.canonicalUrl,
      title: (json.title || fallback.title).trim(),
      authorName: (json.author_name || fallback.authorName).trim(),
      authorUrl: (json.author_url || fallback.authorUrl).trim(),
      thumbnailUrl: (json.thumbnail_url || fallback.thumbnailUrl).trim(),
    };
  } catch {
    return fallback;
  }
}

export function bangunPromptYouTube(mode: YoutubeAnalysisMode, pertanyaan?: string): string {
  const extra = (pertanyaan || '').trim();
  const baseRule =
    'Jawab dalam Bahasa Indonesia baku yang rapi, jelas, dan jujur berdasarkan isi video (ucapan audio maupun teks/kode/website yang terlihat di layar). Jangan mengarang informasi yang tidak ada di video. Sertakan timestamp [MM:SS] pada poin penting.';

  switch (mode) {
    case 'tutorial':
      return [
        baseRule,
        'Tugas: Bedah video ini sebagai panduan teknis/tutorial praktis:',
        '1. **Ringkasan Inti** (2–3 kalimat: apa yang dibahas dan tujuannya).',
        '2. **Alat, Situs, Model, atau Layanan yang Disebut/Ditampilkan di Layar** (daftar lengkap beserta URL/nama persisnya bila terlihat).',
        '3. **Langkah-Langkah Praktis Berurutan** (dengan timestamp [MM:SS] dan perintah/kode penting bila ada).',
        '4. **Kelebihan, Batasan, & Catatan Keamanan/Risiko** (mis. batasan kuota gratis, syarat login, atau risiko privasi).',
        extra ? `\nFokus tambahan dari pengguna: ${extra}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    case 'transkrip':
      return [
        baseRule,
        'Tugas: Buat catatan transkrip terstruktur per bagian/bab dengan timestamp [MM:SS] dari awal sampai akhir video, termasuk teks/judul penting yang muncul di layar.',
        extra ? `\nCatatan tambahan dari pengguna: ${extra}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    case 'tanya':
      return [
        baseRule,
        `Jawab pertanyaan pengguna secara langsung, rinci, dan disertai bukti timestamp [MM:SS] dari video:\n\nPertanyaan: ${extra || 'Jelaskan isi utama video ini.'}`,
      ].join('\n');
    case 'ringkas':
    default:
      return [
        baseRule,
        'Tugas: Buat ringkasan lengkap video ini:',
        '1. **Inti Utama** (3–4 kalimat).',
        '2. **Poin-Poin Kunci** (bullet dengan timestamp [MM:SS]).',
        '3. **Kesimpulan & Tindak Lanjut** yang bisa langsung diterapkan.',
        extra ? `\nFokus tambahan dari pengguna: ${extra}` : '',
      ]
        .filter(Boolean)
        .join('\n');
  }
}

export async function bacaRiwayatYouTube(dataDir: string): Promise<YouTubeHistoryEntry[]> {
  try {
    const raw = await fs.readFile(path.join(dataDir, RIWAYAT_FILE), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as YouTubeHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

async function tulisRiwayatYouTube(dataDir: string, items: YouTubeHistoryEntry[]): Promise<void> {
  await fs.mkdir(dataDir, { recursive: true });
  const target = path.join(dataDir, RIWAYAT_FILE);
  const tmp = path.join(dataDir, `.${RIWAYAT_FILE}.tmp-${process.pid}-${Date.now()}`);
  await fs.writeFile(tmp, `${JSON.stringify(items.slice(0, MAX_RIWAYAT), null, 2)}\n`, { mode: 0o600 });
  await fs.rename(tmp, target);
}

export async function hapusRiwayatYouTube(dataDir: string, id: string): Promise<boolean> {
  const list = await bacaRiwayatYouTube(dataDir);
  const next = list.filter((item) => item.id !== id);
  if (next.length === list.length) return false;
  await tulisRiwayatYouTube(dataDir, next);
  return true;
}

export async function analisisVideoYouTube(opts: {
  url: string;
  mode?: YoutubeAnalysisMode;
  pertanyaan?: string;
  model?: string;
  paksaSegar?: boolean;
  dataDir: string;
  fetchFn?: typeof fetch;
}): Promise<{ entry: YouTubeHistoryEntry; dariCache: boolean }> {
  const fetchFn = opts.fetchFn ?? fetch;
  const parsed = parseYouTubeUrl(opts.url);
  if (!parsed) {
    throw new Error('Tautan YouTube tidak valid. Contoh: https://youtu.be/... atau https://www.youtube.com/watch?v=...');
  }

  const mode: YoutubeAnalysisMode = opts.mode && ALLOWED_MODES.has(opts.mode) ? opts.mode : 'ringkas';
  const pertanyaan = (opts.pertanyaan || '').trim();
  const model = opts.model && ALLOWED_MODEL_IDS.has(opts.model) ? opts.model : DEFAULT_MODEL;

  const existingList = await bacaRiwayatYouTube(opts.dataDir);
  if (!opts.paksaSegar) {
    const cached = existingList.find(
      (item) =>
        item.videoId === parsed.videoId &&
        item.mode === mode &&
        item.pertanyaan === pertanyaan &&
        item.model === model
    );
    if (cached) {
      return { entry: cached, dariCache: true };
    }
  }

  const { status, plainKey } = cekStatusKunciGemini(opts.dataDir);
  if (!status.siap || !plainKey) {
    throw new Error(
      status.perluSimpanUlang
        ? 'Kunci Gemini lama perlu disimpan ulang sekali di tombol "Atur Kunci Gemini" agar terenkripsi format Sorbit terbaru.'
        : 'Kunci API Gemini belum diatur. Tempel kunci gratis dari Google AI Studio (aistudio.google.com/apikey) terlebih dahulu.'
    );
  }

  const info = await ambilInfoYouTube(parsed.canonicalUrl, fetchFn);
  const prompt = bangunPromptYouTube(mode, pertanyaan);

  const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const geminiRes = await fetchFn(apiUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': plainKey,
    },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            {
              fileData: {
                fileUri: parsed.canonicalUrl,
                mimeType: 'video/mp4',
              },
            },
            { text: prompt },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
  });

  if (!geminiRes.ok) {
    let errMsg = '';
    try {
      const errJson = (await geminiRes.json()) as { error?: { message?: string } };
      errMsg = errJson.error?.message || '';
    } catch {
      errMsg = await geminiRes.text().catch(() => '');
    }
    if (geminiRes.status === 401 || geminiRes.status === 403) {
      throw new Error('Kunci API Gemini ditolak oleh Google. Periksa atau perbarui kunci di "Atur Kunci Gemini".');
    }
    if (geminiRes.status === 429) {
      throw new Error('Kuota gratis Google AI Studio sedang penuh sesaat (HTTP 429). Coba lagi 1 menit lagi.');
    }
    if (geminiRes.status === 400) {
      throw new Error(
        `Video tidak dapat diproses oleh Gemini API (pastikan video bersifat Publik/Unlisted dan tidak dibatasi usia). ${errMsg.slice(0, 140)}`.trim()
      );
    }
    throw new Error(`Gemini API mengembalikan galat HTTP ${geminiRes.status}: ${errMsg.slice(0, 180)}`.trim());
  }

  const payload = (await geminiRes.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
      finishReason?: string;
    }>;
  };
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  const hasil = parts
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();

  if (!hasil) {
    throw new Error('Gemini tidak mengembalikan teks analisis untuk video ini (kemungkinan video kosong atau terblokir filter).');
  }

  const entry: YouTubeHistoryEntry = {
    id: `yt_${crypto.randomBytes(6).toString('hex')}`,
    videoId: info.videoId,
    canonicalUrl: info.canonicalUrl,
    title: info.title,
    authorName: info.authorName,
    thumbnailUrl: info.thumbnailUrl,
    mode,
    pertanyaan,
    model,
    hasil,
    createdAt: Date.now(),
  };

  const deduped = existingList.filter(
    (item) =>
      !(
        item.videoId === entry.videoId &&
        item.mode === entry.mode &&
        item.pertanyaan === entry.pertanyaan &&
        item.model === entry.model
      )
  );
  await tulisRiwayatYouTube(opts.dataDir, [entry, ...deduped]);

  return { entry, dariCache: false };
}

/** Menyimpan hasil analisis YouTube ke vault Catatan Bos (`40-Referensi/`). */
export async function simpanHasilKeCatatan(
  vaultDir: string,
  entry: Pick<YouTubeHistoryEntry, 'title' | 'authorName' | 'canonicalUrl' | 'mode' | 'model' | 'hasil'>
): Promise<{ pathRelatif: string; namaBerkas: string }> {
  const safeTitle = (entry.title || 'Video YouTube')
    .replace(/[\\/:*?"<>|#[\]\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
  const namaBerkas = `YouTube - ${safeTitle || 'Ringkasan'}.md`;
  const folderRel = '40-Referensi';
  const targetDir = path.resolve(vaultDir, folderRel);
  const targetFile = path.resolve(targetDir, namaBerkas);
  const vaultAbs = path.resolve(vaultDir);

  if (!targetFile.startsWith(vaultAbs + path.sep)) {
    throw new Error('Jalur catatan tidak sah.');
  }

  await fs.mkdir(targetDir, { recursive: true });
  const tanggal = new Date().toISOString().slice(0, 10);
  const markdown = [
    `# ${entry.title}`,
    '',
    `- **Sumber:** ${entry.canonicalUrl}`,
    `- **Channel:** ${entry.authorName}`,
    `- **Mode Analisis:** ${entry.mode} (${entry.model})`,
    `- **Tanggal:** ${tanggal}`,
    `- **Tag:** #youtube #referensi`,
    '',
    '---',
    '',
    entry.hasil,
    '',
  ].join('\n');

  const tmp = path.join(targetDir, `.${namaBerkas}.tmp-${process.pid}-${Date.now()}`);
  await fs.writeFile(tmp, markdown, 'utf8');
  await fs.rename(tmp, targetFile);

  return { pathRelatif: `${folderRel}/${namaBerkas}`, namaBerkas };
}

function kirimJson(res: ServerResponse, kode: number, data: unknown): void {
  res.writeHead(kode, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function bacaJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw new Error('TERLALU_BESAR');
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

export async function layaniYoutubeApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  backendPort: number,
  dataDir: string,
  vaultDir: string,
  fetchFn: typeof fetch = fetch
): Promise<void> {
  if (!(await sudahMasuk(req, backendPort))) {
    kirimJson(res, 401, { ok: false, error: 'PERLU_MASUK' });
    return;
  }

  const sub = url.pathname.slice(YOUTUBE_API_PREFIX.length);
  const method = (req.method || 'GET').toUpperCase();

  try {
    if (method === 'GET' && sub === 'status') {
      const { status } = cekStatusKunciGemini(dataDir);
      const riwayat = await bacaRiwayatYouTube(dataDir);
      kirimJson(res, 200, {
        ok: true,
        ...status,
        models: YOUTUBE_ALLOWED_MODELS,
        jumlahRiwayat: riwayat.length,
      });
      return;
    }

    if (method === 'POST' && sub === 'kunci') {
      const body = await bacaJsonBody(req);
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey : '';
      const status = await simpanKunciGemini(dataDir, apiKey, fetchFn);
      kirimJson(res, 200, { ok: true, ...status });
      return;
    }

    if (method === 'GET' && sub === 'info') {
      const targetUrl = url.searchParams.get('url') || '';
      const info = await ambilInfoYouTube(targetUrl, fetchFn);
      kirimJson(res, 200, { ok: true, info });
      return;
    }

    if (method === 'POST' && sub === 'analisis') {
      const body = await bacaJsonBody(req);
      const result = await analisisVideoYouTube({
        url: typeof body.url === 'string' ? body.url : '',
        mode: typeof body.mode === 'string' ? (body.mode as YoutubeAnalysisMode) : 'ringkas',
        pertanyaan: typeof body.pertanyaan === 'string' ? body.pertanyaan : '',
        model: typeof body.model === 'string' ? body.model : DEFAULT_MODEL,
        paksaSegar: body.paksaSegar === true,
        dataDir,
        fetchFn,
      });
      kirimJson(res, 200, { ok: true, ...result });
      return;
    }

    if (method === 'GET' && sub === 'riwayat') {
      const riwayat = await bacaRiwayatYouTube(dataDir);
      kirimJson(res, 200, { ok: true, riwayat });
      return;
    }

    const delMatch = /^riwayat\/([^/]+)$/.exec(sub);
    if (method === 'DELETE' && delMatch) {
      const deleted = await hapusRiwayatYouTube(dataDir, decodeURIComponent(delMatch[1]));
      kirimJson(res, deleted ? 200 : 404, { ok: deleted });
      return;
    }

    if (method === 'POST' && sub === 'simpan-catatan') {
      const body = await bacaJsonBody(req);
      const saved = await simpanHasilKeCatatan(vaultDir, {
        title: typeof body.title === 'string' ? body.title : 'Video YouTube',
        authorName: typeof body.authorName === 'string' ? body.authorName : 'YouTube',
        canonicalUrl: typeof body.canonicalUrl === 'string' ? body.canonicalUrl : '',
        mode: typeof body.mode === 'string' ? (body.mode as YoutubeAnalysisMode) : 'ringkas',
        model: typeof body.model === 'string' ? body.model : DEFAULT_MODEL,
        hasil: typeof body.hasil === 'string' ? body.hasil : '',
      });
      kirimJson(res, 200, { ok: true, ...saved });
      return;
    }

    kirimJson(res, 404, { ok: false, error: 'TIDAK_DITEMUKAN' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Terjadi kesalahan pada layanan YouTube';
    const kode = msg === 'TERLALU_BESAR' ? 413 : 400;
    kirimJson(res, kode, { ok: false, error: msg });
  }
}

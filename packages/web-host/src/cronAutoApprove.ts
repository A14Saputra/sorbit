/**
 * Daemon & API Auto-Izin Otonom khusus Tugas Terjadwal (`/cron-otonom-api/*`).
 *
 * Masalah yang diselesaikan:
 * Saat tugas terjadwal berjalan di latar belakang (mis. pukul 08:00 WIB ketika HP Bos
 * terkunci), agen ACP seperti `agy acp` (Antigravity Pro) yang tidak memiliki mode `yolo`
 * berhenti di `accept-edits` dan menunggu tombol Allow pada perintah shell (`execute`) atau
 * baca berkas di luar workspace.
 *
 * Solusi aman (tanpa mengubah biner `aioncore`):
 * - Daemon berjalan 24/7 di `web-host` memantau tugas terjadwal aktif lewat API resmi `aioncore`.
 * - HANYA menyetujui permintaan izin pada percakapan yang sedang mengeksekusi pemicu
 *   `[Scheduled Task Execution]` (dalam jendela aktif 45 menit) dan tidak dinonaktifkan Bos.
 * - Obrolan manual biasa milik Bos TIDAK PERNAH ikut di-auto-approve.
 * - Ketika tugas terjadwal selesai, otomatis mendorong notifikasi asli ke antrean APK Android
 *   (dan Telegram/Webhook bila aktif).
 */

import fs from 'node:fs/promises';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { sudahMasuk } from './cadangan.js';
import { bacaKonfigNotifikasi, kirimNotifikasiEksternal, tambahAntreanNotifikasi } from './notifikasi.js';

export const CRON_OTONOM_API_PREFIX = '/cron-otonom-api/';

const CONFIG_FILE = 'cron-otonom.json';
const SCHEDULED_MARKER = '[Scheduled Task Execution]';
const ACTIVE_WINDOW_MS = 45 * 60 * 1000; // 45 menit
const CONFIRM_DEDUP_MS = 15 * 1000; // hindari kirim ulang call_id sama dalam 15 detik
const MAX_RECENT_APPROVALS = 30;
const MAX_BODY_BYTES = 16 * 1024;

export interface CronOtonomConfig {
  disabledJobIds: string[];
}

export interface CronAutoApprovalRecord {
  at: number;
  jobId: string;
  jobName: string;
  conversationId: string;
  callId: string;
  title: string;
  option: string;
}

export interface CronJobApiRecord {
  id: string;
  name: string;
  enabled?: boolean;
  target?: {
    execution_mode?: string;
  };
  metadata?: {
    conversation_id?: string;
  };
  state?: {
    last_run_at_ms?: number | null;
    last_status?: string | null;
    last_error?: string | null;
  };
}

export interface ConfirmationOptionApi {
  label?: string | null;
  value?: string | null;
}

export interface PendingConfirmationApi {
  id?: string;
  call_id?: string;
  msg_id?: string;
  title?: string;
  options?: ConfirmationOptionApi[];
}

interface ConversationMessageApi {
  id?: string;
  type?: string;
  position?: string;
  created_at?: number;
  content?: string | { content?: string };
}

interface CronConversationApi {
  id?: string;
  updated_at?: number;
  created_at?: number;
}

const DENY_RE = /\b(deny|reject|cancel|decline|abort|tolak|batal|no)\b/i;
const ALLOW_LABEL_RE = /^(always\s+allow|allow|approve|proceed|accept|izinkan|setuju|lanjut)/i;

const PRIORITY_ALLOW_VALUES = [
  'allow_always',
  'proceed_always',
  'allow_once',
  'proceed_once',
  'allow',
  'approve',
  'proceed',
  'yes',
];

/**
 * Memilih nilai opsi persetujuan terbaik dari daftar opsi konfirmasi.
 * Secara ketat menolak semua opsi yang berindikasi Deny/Reject/Cancel.
 */
export function pilihOpsiSetuju(options?: ConfirmationOptionApi[]): string | null {
  if (!Array.isArray(options) || options.length === 0) return null;

  const aman = options
    .map((opt) => ({
      value: typeof opt?.value === 'string' ? opt.value.trim() : '',
      label: typeof opt?.label === 'string' ? opt.label.trim() : '',
    }))
    .filter((opt) => opt.value.length > 0 && !DENY_RE.test(opt.value) && !DENY_RE.test(opt.label));

  if (aman.length === 0) return null;

  for (const preferred of PRIORITY_ALLOW_VALUES) {
    const exact = aman.find((opt) => opt.value.toLowerCase() === preferred);
    if (exact) return exact.value;
  }

  const byLabel = aman.find((opt) => ALLOW_LABEL_RE.test(opt.label));
  if (byLabel) return byLabel.value;

  const byValuePrefix = aman.find((opt) => /^(allow|proceed|approve)/i.test(opt.value));
  return byValuePrefix ? byValuePrefix.value : null;
}

/**
 * Mengecek apakah pesan pengguna paling akhir pada percakapan adalah pemicu
 * `[Scheduled Task Execution]` yang masih berada di dalam jendela eksekusi aktif.
 */
export function sedangEksekusiTugasTerjadwal(
  messages: ConversationMessageApi[],
  nowMs: number = Date.now(),
  windowMs: number = ACTIVE_WINDOW_MS
): boolean {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.type !== 'text' || msg?.position !== 'right') continue;
    const rawText = typeof msg.content === 'string' ? msg.content : msg.content?.content;
    if (typeof rawText !== 'string') return false;
    if (!rawText.trimStart().startsWith(SCHEDULED_MARKER)) return false;
    const createdAt = typeof msg.created_at === 'number' ? msg.created_at : 0;
    if (createdAt > 0 && nowMs - createdAt > windowMs) return false;
    return true;
  }
  return false;
}

function ekstrakRingkasanBalasanTerakhir(messages: ConversationMessageApi[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.type !== 'text' || msg?.position !== 'left') continue;
    const rawText = typeof msg.content === 'string' ? msg.content : msg.content?.content;
    if (typeof rawText !== 'string') continue;
    const cleaned = rawText
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[#*_`>]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) continue;
    return cleaned.length > 180 ? `${cleaned.slice(0, 179).trimEnd()}…` : cleaned;
  }
  return '';
}

export async function bacaKonfigCronOtonom(dataDir: string): Promise<CronOtonomConfig> {
  try {
    const raw = await fs.readFile(path.join(dataDir, CONFIG_FILE), 'utf8');
    const parsed = JSON.parse(raw) as Partial<CronOtonomConfig>;
    const disabledJobIds = Array.isArray(parsed.disabledJobIds)
      ? parsed.disabledJobIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
    return { disabledJobIds: Array.from(new Set(disabledJobIds)) };
  } catch {
    return { disabledJobIds: [] };
  }
}

export async function simpanKonfigCronOtonom(dataDir: string, konfig: CronOtonomConfig): Promise<void> {
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(
    path.join(dataDir, CONFIG_FILE),
    JSON.stringify({ disabledJobIds: Array.from(new Set(konfig.disabledJobIds)) }, null, 2),
    { mode: 0o600 }
  );
}

export interface CronAutoApproveStats {
  totalAutoApproved: number;
  recentApprovals: CronAutoApprovalRecord[];
}

export interface CronAutoApproveHandle {
  stop: () => void;
  tick: () => Promise<{ approved: number; notified: number }>;
  getStats: () => CronAutoApproveStats;
}

export interface CronAutoApproveOptions {
  backendPort: number;
  dataDir: string;
  pollIntervalMs?: number;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
}

async function fetchJson<T>(
  fetchFn: typeof fetch,
  url: string,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data?: T }> {
  try {
    const res = await fetchFn(url, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(8000),
    });
    const parsed = (await res.json().catch((): null => null)) as { success?: boolean; data?: T } | T | null;
    const data =
      parsed && typeof parsed === 'object' && 'data' in parsed ? (parsed as { data?: T }).data : (parsed as T);
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0 };
  }
}

export function mulaiDaemonCronOtonom(opts: CronAutoApproveOptions): CronAutoApproveHandle {
  const fetchFn = opts.fetchFn ?? fetch;
  const nowFn = opts.nowFn ?? Date.now;
  const baseUrl = `http://127.0.0.1:${opts.backendPort}`;
  const pollIntervalMs = opts.pollIntervalMs ?? 3000;

  let stopped = false;
  let inFlight = false;
  let initializedRuns = false;
  let totalAutoApproved = 0;
  const recentApprovals: CronAutoApprovalRecord[] = [];
  const recentlyConfirmed = new Map<string, number>();
  const lastRunByJob = new Map<string, number>();

  const pruneConfirmCache = (now: number): void => {
    for (const [key, ts] of recentlyConfirmed.entries()) {
      if (now - ts > CONFIRM_DEDUP_MS) {
        recentlyConfirmed.delete(key);
      }
    }
  };

  const konfirmasiSatu = async (
    job: CronJobApiRecord,
    conversationId: string,
    item: PendingConfirmationApi,
    now: number
  ): Promise<boolean> => {
    const callId = item.call_id || item.id;
    if (!callId) return false;
    const dedupKey = `${conversationId}:${callId}`;
    const lastSent = recentlyConfirmed.get(dedupKey);
    if (lastSent !== undefined && now - lastSent < CONFIRM_DEDUP_MS) {
      return false;
    }

    const allowOption = pilihOpsiSetuju(item.options);
    if (!allowOption) return false;

    const msgId = item.msg_id || item.id || callId;
    const confirmUrl = `${baseUrl}/api/conversations/${encodeURIComponent(conversationId)}/confirmations/${encodeURIComponent(callId)}/confirm`;

    // Format 1: ACP (string option value langsung di field `data`)
    let res = await fetchJson(fetchFn, confirmUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ msg_id: msgId, data: allowOption }),
    });

    // Format 2 (fallback): Legacy confirmation (`data: { value }`, `always_allow: true`)
    if (!res.ok && res.status >= 400 && res.status < 500) {
      res = await fetchJson(fetchFn, confirmUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          msg_id: msgId,
          data: { value: allowOption },
          always_allow: allowOption.toLowerCase().includes('always'),
        }),
      });
    }

    if (!res.ok) return false;

    recentlyConfirmed.set(dedupKey, now);
    totalAutoApproved += 1;
    recentApprovals.unshift({
      at: now,
      jobId: job.id,
      jobName: job.name,
      conversationId,
      callId,
      title: item.title || callId,
      option: allowOption,
    });
    if (recentApprovals.length > MAX_RECENT_APPROVALS) {
      recentApprovals.length = MAX_RECENT_APPROVALS;
    }
    return true;
  };

  const prosesSatuPercakapan = async (
    job: CronJobApiRecord,
    conversationId: string,
    verifyMarker: boolean,
    now: number
  ): Promise<number> => {
    const confRes = await fetchJson<PendingConfirmationApi[]>(
      fetchFn,
      `${baseUrl}/api/conversations/${encodeURIComponent(conversationId)}/confirmations`
    );
    const pending = Array.isArray(confRes.data) ? confRes.data : [];
    if (pending.length === 0) return 0;

    if (verifyMarker) {
      const msgRes = await fetchJson<{ items?: ConversationMessageApi[] }>(
        fetchFn,
        `${baseUrl}/api/conversations/${encodeURIComponent(conversationId)}/messages?limit=40`
      );
      const items = Array.isArray(msgRes.data?.items) ? msgRes.data.items : [];
      if (!sedangEksekusiTugasTerjadwal(items, now)) {
        return 0;
      }
    }

    const results = await Promise.all(pending.map((item) => konfirmasiSatu(job, conversationId, item, now)));
    return results.filter(Boolean).length;
  };

  const kirimNotifSelesai = async (job: CronJobApiRecord, convId?: string): Promise<boolean> => {
    const statusOk = job.state?.last_status === 'ok';
    const judul = statusOk ? `Tugas Terjadwal Selesai: ${job.name}` : `Tugas Terjadwal Gagal: ${job.name}`;
    let pesan = statusOk
      ? 'Pesan hasil tugas terjadwal sudah terkirim otomatis di Sorbit.'
      : `Galat: ${job.state?.last_error || 'Eksekusi terhenti'}`;

    if (statusOk && convId) {
      const msgRes = await fetchJson<{ items?: ConversationMessageApi[] }>(
        fetchFn,
        `${baseUrl}/api/conversations/${encodeURIComponent(convId)}/messages?limit=10`
      );
      const items = Array.isArray(msgRes.data?.items) ? msgRes.data.items : [];
      const preview = ekstrakRingkasanBalasanTerakhir(items);
      if (preview) pesan = preview;
    }

    const rute = convId ? `/conversation/${convId}` : `/scheduled/${job.id}`;
    try {
      await tambahAntreanNotifikasi(opts.dataDir, { judul, pesan, rute });
      const konfigNotif = await bacaKonfigNotifikasi(opts.dataDir);
      if (konfigNotif.aktif && konfigNotif.kirimSaatSelesai) {
        await kirimNotifikasiEksternal(konfigNotif, judul, pesan, fetchFn);
      }
      return true;
    } catch {
      return false;
    }
  };

  const prosesSatuJob = async (
    job: CronJobApiRecord,
    disabledSet: ReadonlySet<string>,
    now: number
  ): Promise<{ approved: number; notified: number }> => {
    let approved = 0;
    let notified = 0;

    // 1. Auto-approve izin tertunda bila otonom aktif untuk jadwal ini
    if (!disabledSet.has(job.id)) {
      const execMode = job.target?.execution_mode || 'existing';
      if (execMode === 'new_conversation') {
        const convsRes = await fetchJson<CronConversationApi[]>(
          fetchFn,
          `${baseUrl}/api/cron/jobs/${encodeURIComponent(job.id)}/conversations`
        );
        const convs = Array.isArray(convsRes.data) ? convsRes.data : [];
        const recentIds = convs
          .filter((c): c is CronConversationApi & { id: string } => {
            if (!c?.id) return false;
            const ts = c.updated_at ?? c.created_at ?? 0;
            return ts === 0 || now - ts <= ACTIVE_WINDOW_MS;
          })
          .slice(0, 2)
          .map((c) => c.id);

        const counts = await Promise.all(
          recentIds.map((convId) => prosesSatuPercakapan(job, convId, false, now))
        );
        approved += counts.reduce((sum, n) => sum + n, 0);
      } else if (job.metadata?.conversation_id) {
        approved += await prosesSatuPercakapan(job, job.metadata.conversation_id, true, now);
      }
    }

    // 2. Deteksi tugas terjadwal baru saja selesai → dorong notifikasi APK
    const lastRun = typeof job.state?.last_run_at_ms === 'number' ? job.state.last_run_at_ms : 0;
    const prevRun = lastRunByJob.get(job.id);
    if (!initializedRuns) {
      if (lastRun > 0) lastRunByJob.set(job.id, lastRun);
    } else if (lastRun > 0 && (prevRun === undefined || lastRun > prevRun)) {
      lastRunByJob.set(job.id, lastRun);
      let notifConvId = job.metadata?.conversation_id;
      if (!notifConvId && job.target?.execution_mode === 'new_conversation') {
        const convsRes = await fetchJson<CronConversationApi[]>(
          fetchFn,
          `${baseUrl}/api/cron/jobs/${encodeURIComponent(job.id)}/conversations`
        );
        notifConvId = convsRes.data?.[0]?.id;
      }
      if (await kirimNotifSelesai(job, notifConvId)) {
        notified += 1;
      }
    }

    return { approved, notified };
  };

  const tick = async (): Promise<{ approved: number; notified: number }> => {
    if (stopped || inFlight) return { approved: 0, notified: 0 };
    inFlight = true;
    try {
      const now = nowFn();
      pruneConfirmCache(now);

      const jobsRes = await fetchJson<CronJobApiRecord[]>(fetchFn, `${baseUrl}/api/cron/jobs`);
      const jobs = Array.isArray(jobsRes.data) ? jobsRes.data : [];
      if (jobs.length === 0) {
        initializedRuns = true;
        return { approved: 0, notified: 0 };
      }

      const konfig = await bacaKonfigCronOtonom(opts.dataDir);
      const disabledSet = new Set(konfig.disabledJobIds);

      const results = await Promise.all(jobs.map((job) => prosesSatuJob(job, disabledSet, now)));
      initializedRuns = true;

      return results.reduce(
        (acc, r) => ({ approved: acc.approved + r.approved, notified: acc.notified + r.notified }),
        { approved: 0, notified: 0 }
      );
    } finally {
      inFlight = false;
    }
  };

  const timer =
    pollIntervalMs > 0
      ? setInterval(() => {
          void tick();
        }, pollIntervalMs)
      : null;

  if (timer && typeof timer.unref === 'function') {
    timer.unref();
  }

  // Jalankan pengecekan awal 1.5 detik setelah start agar backend sudah siap.
  if (pollIntervalMs > 0) {
    const bootTimer = setTimeout(() => {
      void tick();
    }, 1500);
    if (typeof bootTimer.unref === 'function') bootTimer.unref();
  }

  return {
    stop: () => {
      stopped = true;
      if (timer) clearInterval(timer);
    },
    tick,
    getStats: () => ({
      totalAutoApproved,
      recentApprovals: [...recentApprovals],
    }),
  };
}

function kirimJson(res: ServerResponse, kode: number, data: unknown): void {
  res.writeHead(kode, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function bacaJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw new Error('TERLALU_BESAR');
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? (JSON.parse(raw) as unknown) : {};
}

export async function layaniCronOtonomApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  backendPort: number,
  dataDir: string,
  getStats?: () => CronAutoApproveStats
): Promise<void> {
  if (!(await sudahMasuk(req, backendPort))) {
    kirimJson(res, 401, { ok: false, error: 'PERLU_MASUK' });
    return;
  }

  const sub = url.pathname.slice(CRON_OTONOM_API_PREFIX.length);

  if (req.method === 'GET' && sub === 'status') {
    const konfig = await bacaKonfigCronOtonom(dataDir);
    const stats = getStats?.() ?? { totalAutoApproved: 0, recentApprovals: [] };
    kirimJson(res, 200, {
      ok: true,
      disabledJobIds: konfig.disabledJobIds,
      totalAutoApproved: stats.totalAutoApproved,
      recentApprovals: stats.recentApprovals,
    });
    return;
  }

  if (req.method === 'POST' && sub === 'atur') {
    let body: unknown;
    try {
      body = await bacaJsonBody(req);
    } catch {
      kirimJson(res, 400, { ok: false, error: 'JSON_TIDAK_VALID' });
      return;
    }

    const jobId = typeof (body as { jobId?: unknown })?.jobId === 'string' ? (body as { jobId: string }).jobId.trim() : '';
    const enabled = (body as { enabled?: unknown })?.enabled;
    if (!jobId || typeof enabled !== 'boolean') {
      kirimJson(res, 400, { ok: false, error: 'PARAMETER_TIDAK_LENGKAP' });
      return;
    }

    const konfig = await bacaKonfigCronOtonom(dataDir);
    const nextDisabled = new Set(konfig.disabledJobIds);
    if (enabled) {
      nextDisabled.delete(jobId);
    } else {
      nextDisabled.add(jobId);
    }
    const saved = { disabledJobIds: Array.from(nextDisabled) };
    await simpanKonfigCronOtonom(dataDir, saved);
    kirimJson(res, 200, {
      ok: true,
      jobId,
      enabled,
      disabledJobIds: saved.disabledJobIds,
    });
    return;
  }

  kirimJson(res, 404, { ok: false, error: 'TIDAK_DITEMUKAN' });
}

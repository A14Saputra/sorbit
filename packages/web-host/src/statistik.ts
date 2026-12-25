/**
 * Layanan Dasbor Token, Kuota, & Performa Agen (`/statistik-api/*`).
 *
 * Menggabungkan 2 sumber data secara jujur & transparan:
 * 1. Buku catatan token & biaya lintas perangkat (`<dataDir>/statistik-pemakaian.json`),
 *    disinkronkan dari frame `acp_context_usage` + peringatan batas kuota ke APK & Telegram.
 * 2. Metrik aktivitas, kesehatan agen, & performa tugas terjadwal (read-only `mode=ro`
 *    dari `aionui-backend.db` + statistik daemon auto-izin `cronAutoApprove`).
 *
 * Tidak pernah mengubah skema atau menulis ke `aionui-backend.db`.
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { sudahMasuk } from './cadangan.js';
import type { CronAutoApproveStats } from './cronAutoApprove.js';
import { bacaKonfigNotifikasi, kirimNotifikasiEksternal, tambahAntreanNotifikasi } from './notifikasi.js';

const execFileAsync = promisify(execFile);

export const STATISTIK_API_PREFIX = '/statistik-api/';
const STORE_FILE = 'statistik-pemakaian.json';
const DB_CANDIDATES = ['sorbit.db', 'aionui-backend.db'] as const;
const MAX_BODY_BYTES = 32 * 1024;
const MAX_DAYS = 400;
const MAX_CONVS = 200;
const MAX_DEDUP = 250;
const DB_CACHE_TTL_MS = 10_000;

export interface StatistikBucket {
  input: number;
  output: number;
  tokens: number;
  cost: number;
  turns: number;
}

export interface StatistikBatas {
  dailyTokens: number;
  monthlyTokens: number;
  dailyCost: number;
  monthlyCost: number;
  notifAktif: boolean;
}

export interface StatistikConvEntry {
  name: string;
  agentName: string;
  modelId: string;
  currency: string;
  updatedAt: number;
  total: StatistikBucket;
}

export interface StatistikAgentToken {
  agentName: string;
  modelId: string;
  tokens: number;
  cost: number;
  turns: number;
}

export interface StatistikStore {
  v: 1;
  currency: string;
  days: Record<string, StatistikBucket>;
  convs: Record<string, StatistikConvEntry>;
  agents: Record<string, StatistikAgentToken>;
  models: Record<string, { tokens: number; cost: number; turns: number }>;
  dedupKeys: string[];
  batas: StatistikBatas;
  alerted: string[];
}

export interface CatatPemakaianPayload {
  conversationId: string;
  name?: string;
  agentName?: string;
  modelId?: string;
  input?: number;
  output?: number;
  cost?: number;
  currency?: string;
  countedTurn?: boolean;
  dedupKey?: string;
}

export interface DbAktivitasHarian {
  pesan: number;
  langkahAlat: number;
  pemikiran: number;
}

export interface DbAgenInfo {
  id: string;
  nama: string;
  status: 'online' | 'offline' | 'unknown';
  latensiMs: number;
  terakhirSukses: number | null;
  terakhirGagal: number | null;
  pesan7Hari: number;
  alat7Hari: number;
}

export interface DbCronJobInfo {
  id: string;
  nama: string;
  enabled: boolean;
  jadwal: string;
  statusTerakhir: string;
  errorTerakhir: string;
  runCount: number;
  lastRunAt: number | null;
  nextRunAt: number | null;
  durasiRataMs: number;
}

export interface DbCronRingkas {
  aktif: number;
  totalJadwal: number;
  totalJalan: number;
  sukses: number;
  gagal: number;
  tingkatSuksesPersen: number;
  jadwal: DbCronJobInfo[];
}

export interface DbConvAktif {
  id: string;
  judul: string;
  agentId: string;
  modelId: string;
  pesan: number;
  langkahAlat: number;
  diubah: number;
}

export interface DbStatistikSnapshot {
  harian: Record<string, DbAktivitasHarian>;
  agen: DbAgenInfo[];
  cron: DbCronRingkas;
  topPercakapan: DbConvAktif[];
}

const emptyBucket = (): StatistikBucket => ({ input: 0, output: 0, tokens: 0, cost: 0, turns: 0 });

export const emptyStatistikStore = (): StatistikStore => ({
  v: 1,
  currency: 'USD',
  days: {},
  convs: {},
  agents: {},
  models: {},
  dedupKeys: [],
  batas: {
    dailyTokens: 0,
    monthlyTokens: 0,
    dailyCost: 0,
    monthlyCost: 0,
    notifAktif: true,
  },
  alerted: [],
});

const pad2 = (n: number): string => String(n).padStart(2, '0');

export function kunciHariLokal(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function kunciBulanLokal(ms: number): string {
  return kunciHariLokal(ms).slice(0, 7);
}

const angkaAman = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

function tambahKeBucket(b: StatistikBucket, input: number, output: number, cost: number, turn: boolean): void {
  b.input += input;
  b.output += output;
  b.tokens += input + output;
  b.cost += cost;
  if (turn) b.turns += 1;
}

export async function bacaStatistikStore(dataDir: string): Promise<StatistikStore> {
  const filePath = path.join(dataDir, STORE_FILE);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StatistikStore>;
    if (!parsed || parsed.v !== 1) return emptyStatistikStore();
    const base = emptyStatistikStore();
    return {
      ...base,
      ...parsed,
      days: parsed.days ?? {},
      convs: parsed.convs ?? {},
      agents: parsed.agents ?? {},
      models: parsed.models ?? {},
      dedupKeys: Array.isArray(parsed.dedupKeys) ? parsed.dedupKeys : [],
      batas: { ...base.batas, ...parsed.batas },
      alerted: Array.isArray(parsed.alerted) ? parsed.alerted : [],
    };
  } catch {
    return emptyStatistikStore();
  }
}

export async function simpanStatistikStore(dataDir: string, store: StatistikStore): Promise<void> {
  await fs.mkdir(dataDir, { recursive: true });
  const target = path.join(dataDir, STORE_FILE);
  const tmp = path.join(dataDir, `.${STORE_FILE}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(store, null, 2), 'utf8');
  await fs.rename(tmp, target);
}

function hitungTotalHari(store: StatistikStore, nowMs: number): StatistikBucket {
  return store.days[kunciHariLokal(nowMs)] ?? emptyBucket();
}

function hitungTotalBulan(store: StatistikStore, nowMs: number): StatistikBucket {
  const prefix = kunciBulanLokal(nowMs);
  const total = emptyBucket();
  for (const [day, b] of Object.entries(store.days)) {
    if (!day.startsWith(prefix)) continue;
    total.input += b.input;
    total.output += b.output;
    total.tokens += b.tokens;
    total.cost += b.cost;
    total.turns += b.turns;
  }
  return total;
}

function formatAngkaId(n: number): string {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 4 }).format(n);
}

/**
 * Cek batas kuota harian/bulanan; mengembalikan pesan peringatan baru (maks 1x per periode).
 */
export function cekBatasKuotaServer(store: StatistikStore, nowMs: number): string[] {
  const today = kunciHariLokal(nowMs);
  const month = kunciBulanLokal(nowMs);
  const h = hitungTotalHari(store, nowMs);
  const b = hitungTotalBulan(store, nowMs);
  const lim = store.batas;
  const cur = store.currency || 'USD';

  const cekList: Array<{ flag: string; over: boolean; teks: string }> = [
    {
      flag: `d:${today}:tokens`,
      over: lim.dailyTokens > 0 && h.tokens >= lim.dailyTokens,
      teks: `Token hari ini sudah ${formatAngkaId(h.tokens)} dari batas ${formatAngkaId(lim.dailyTokens)}.`,
    },
    {
      flag: `d:${today}:cost`,
      over: lim.dailyCost > 0 && h.cost >= lim.dailyCost,
      teks: `Estimasi biaya hari ini sudah ${cur} ${formatAngkaId(h.cost)} dari batas ${cur} ${formatAngkaId(lim.dailyCost)}.`,
    },
    {
      flag: `m:${month}:tokens`,
      over: lim.monthlyTokens > 0 && b.tokens >= lim.monthlyTokens,
      teks: `Token bulan ini sudah ${formatAngkaId(b.tokens)} dari batas ${formatAngkaId(lim.monthlyTokens)}.`,
    },
    {
      flag: `m:${month}:cost`,
      over: lim.monthlyCost > 0 && b.cost >= lim.monthlyCost,
      teks: `Estimasi biaya bulan ini sudah ${cur} ${formatAngkaId(b.cost)} dari batas ${cur} ${formatAngkaId(lim.monthlyCost)}.`,
    },
  ];

  const pesanBaru: string[] = [];
  for (const c of cekList) {
    if (c.over && !store.alerted.includes(c.flag)) {
      store.alerted.push(c.flag);
      pesanBaru.push(c.teks);
    }
  }
  store.alerted = store.alerted.filter((f) => f.includes(today) || f.includes(month));
  return pesanBaru;
}

/**
 * Catat 1 delta pemakaian token/biaya dari client (deduplikasi lintas perangkat + notifikasi batas kuota).
 */
export async function catatPemakaianServer(
  dataDir: string,
  payload: CatatPemakaianPayload,
  nowMs: number = Date.now(),
  opsi?: { kirimNotif?: boolean }
): Promise<{ ok: boolean; recorded: boolean; alerts: string[] }> {
  const convId = typeof payload.conversationId === 'string' ? payload.conversationId.trim() : '';
  if (!convId) return { ok: false, recorded: false, alerts: [] };

  const input = angkaAman(payload.input);
  const output = angkaAman(payload.output);
  const cost = angkaAman(payload.cost);
  const countedTurn = Boolean(payload.countedTurn ?? input + output > 0);
  if (input + output <= 0 && cost <= 0) {
    return { ok: true, recorded: false, alerts: [] };
  }

  const store = await bacaStatistikStore(dataDir);
  const dedup = typeof payload.dedupKey === 'string' ? payload.dedupKey.trim() : '';
  if (dedup) {
    const fullKey = `${convId}::${dedup}`;
    if (store.dedupKeys.includes(fullKey)) {
      return { ok: true, recorded: false, alerts: [] };
    }
    store.dedupKeys.push(fullKey);
    if (store.dedupKeys.length > MAX_DEDUP) {
      store.dedupKeys = store.dedupKeys.slice(-MAX_DEDUP);
    }
  }

  const currency = typeof payload.currency === 'string' && payload.currency.trim() ? payload.currency.trim() : store.currency || 'USD';
  const name = typeof payload.name === 'string' ? payload.name.trim().slice(0, 120) : '';
  const agentName = typeof payload.agentName === 'string' && payload.agentName.trim() ? payload.agentName.trim().slice(0, 80) : '';
  const modelId = typeof payload.modelId === 'string' && payload.modelId.trim() ? payload.modelId.trim().slice(0, 80) : '';

  const today = kunciHariLokal(nowMs);
  const dayBucket = store.days[today] ?? emptyBucket();
  tambahKeBucket(dayBucket, input, output, cost, countedTurn);
  store.days[today] = dayBucket;

  const prevConv = store.convs[convId] ?? {
    name: name || convId.slice(0, 8),
    agentName,
    modelId,
    currency,
    updatedAt: nowMs,
    total: emptyBucket(),
  };
  tambahKeBucket(prevConv.total, input, output, cost, countedTurn);
  if (name) prevConv.name = name;
  if (agentName) prevConv.agentName = agentName;
  if (modelId) prevConv.modelId = modelId;
  prevConv.currency = currency;
  prevConv.updatedAt = nowMs;
  store.convs[convId] = prevConv;

  if (agentName) {
    const prevAg = store.agents[agentName] ?? { agentName, modelId, tokens: 0, cost: 0, turns: 0 };
    prevAg.tokens += input + output;
    prevAg.cost += cost;
    if (countedTurn) prevAg.turns += 1;
    if (modelId) prevAg.modelId = modelId;
    store.agents[agentName] = prevAg;
  }

  if (modelId) {
    const prevMod = store.models[modelId] ?? { tokens: 0, cost: 0, turns: 0 };
    prevMod.tokens += input + output;
    prevMod.cost += cost;
    if (countedTurn) prevMod.turns += 1;
    store.models[modelId] = prevMod;
  }

  if (cost > 0) store.currency = currency;

  // Pangkas agar ukuran file tetap ramping
  const dayKeys = Object.keys(store.days).toSorted();
  if (dayKeys.length > MAX_DAYS) {
    for (const k of dayKeys.slice(0, dayKeys.length - MAX_DAYS)) {
      delete store.days[k];
    }
  }
  const convKeys = Object.keys(store.convs);
  if (convKeys.length > MAX_CONVS) {
    const tertua = convKeys.toSorted((a, b) => store.convs[a].updatedAt - store.convs[b].updatedAt);
    for (const k of tertua.slice(0, convKeys.length - MAX_CONVS)) {
      delete store.convs[k];
    }
  }

  const alerts = cekBatasKuotaServer(store, nowMs);
  await simpanStatistikStore(dataDir, store);

  if (alerts.length > 0 && store.batas.notifAktif && opsi?.kirimNotif !== false) {
    const pesanGabung = alerts.join(' ');
    try {
      await tambahAntreanNotifikasi(dataDir, {
        judul: 'Peringatan Kuota Sorbit',
        pesan: pesanGabung,
        rute: '/#/statistik',
      });
      const konfigNotif = await bacaKonfigNotifikasi(dataDir);
      if (konfigNotif.aktif) {
        await kirimNotifikasiEksternal(konfigNotif, 'Peringatan Kuota Sorbit', pesanGabung);
      }
    } catch {
      // Jangan gagalkan pencatatan bila pengiriman notifikasi eksternal sementara offline
    }
  }

  return { ok: true, recorded: true, alerts };
}

// ---------------------------------------------------------------- Read-only SQLite snapshot

const PY_READ_STATS_SCRIPT = `
import json, sqlite3, sys, time

db_path = sys.argv[1]
hari = max(1, min(int(sys.argv[2]), 90))
now_ms = int(time.time() * 1000)
cutoff_hari_ms = now_ms - hari * 86400 * 1000
cutoff_7d_ms = now_ms - 7 * 86400 * 1000

con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=3)
cur = con.cursor()

# 1. Aktivitas harian (pesan, langkah alat, pemikiran)
harian = {}
for day, typ, cnt in cur.execute("""
    SELECT date(created_at / 1000, 'unixepoch', 'localtime') AS d, type, COUNT(*)
    FROM messages
    WHERE created_at >= ?
    GROUP BY d, type
""", (cutoff_hari_ms,)):
    if not day:
        continue
    row = harian.setdefault(day, {"pesan": 0, "langkahAlat": 0, "pemikiran": 0})
    if typ == "text":
        row["pesan"] += cnt
    elif typ in ("acp_tool_call", "tool_call"):
        row["langkahAlat"] += cnt
    elif typ == "thinking":
        row["pemikiran"] += cnt

# 2. Peta percakapan (extra.assistant_id & extra.current_model_id)
conv_meta = {}
for cid, name, extra_raw, updated_at in cur.execute("SELECT id, name, extra, updated_at FROM conversations"):
    agent_id = ""
    model_id = ""
    if extra_raw:
        try:
            ex = json.loads(extra_raw)
            aid = str(ex.get("assistant_id") or "")
            if aid.startswith("bare:"):
                aid = aid[5:]
            agent_id = aid
            model_id = str(ex.get("current_model_id") or "")
        except Exception:
            pass
    conv_meta[cid] = {
        "id": cid,
        "judul": name or cid[:8],
        "agentId": agent_id,
        "modelId": model_id,
        "diubah": updated_at or 0,
    }

# Hitung pesan & alat 7 hari per percakapan dan per agen
conv_counts = {}
agent_counts = {}
for cid, typ, cnt in cur.execute("""
    SELECT conversation_id, type, COUNT(*)
    FROM messages
    WHERE created_at >= ?
    GROUP BY conversation_id, type
""", (cutoff_7d_ms,)):
    c = conv_counts.setdefault(cid, {"pesan": 0, "langkahAlat": 0})
    aid = (conv_meta.get(cid) or {}).get("agentId", "")
    a = agent_counts.setdefault(aid, {"pesan": 0, "alat": 0}) if aid else None
    if typ == "text":
        c["pesan"] += cnt
        if a is not None:
            a["pesan"] += cnt
    elif typ in ("acp_tool_call", "tool_call"):
        c["langkahAlat"] += cnt
        if a is not None:
            a["alat"] += cnt

# 3. Kesehatan agen aktif
agen = []
seen_agen = set()
for aid, name, status, lat, ok_at, fail_at in cur.execute("""
    SELECT agent_id, name, last_check_status, last_check_latency_ms, last_success_at, last_failure_at
    FROM agent_metadata
    WHERE enabled = 1
    ORDER BY sort_order ASC, name ASC
"""):
    if aid in seen_agen:
        continue
    seen_agen.add(aid)
    st = status if status in ("online", "offline") else "unknown"
    ac = agent_counts.get(aid, {"pesan": 0, "alat": 0})
    nama_tampil = "Sorbit CLI" if (name or "").strip().lower() == "aion cli" else (name or aid)
    agen.append({
        "id": aid,
        "nama": nama_tampil,
        "status": st,
        "latensiMs": int(lat or 0),
        "terakhirSukses": ok_at,
        "terakhirGagal": fail_at,
        "pesan7Hari": ac["pesan"],
        "alat7Hari": ac["alat"],
    })

# 4. Performa tugas terjadwal (cron_jobs & cron_job_runs)
run_stats = {}
total_jalan = 0
total_sukses = 0
total_gagal = 0
for jid, st, started_at, finished_at in cur.execute("""
    SELECT job_id, status, started_at, finished_at FROM cron_job_runs
"""):
    total_jalan += 1
    if st == "ok":
        total_sukses += 1
    elif st == "error":
        total_gagal += 1
    rs = run_stats.setdefault(jid, {"durasiSum": 0, "durasiCnt": 0})
    if started_at and finished_at and finished_at >= started_at:
        rs["durasiSum"] += (finished_at - started_at)
        rs["durasiCnt"] += 1

jadwal = []
aktif = 0
for jid, name, enabled, desc, last_st, last_err, run_cnt, last_at, next_at in cur.execute("""
    SELECT id, name, enabled, schedule_description, last_status, last_error, run_count, last_run_at, next_run_at
    FROM cron_jobs
    ORDER BY enabled DESC, updated_at DESC
"""):
    if enabled:
        aktif += 1
    rs = run_stats.get(jid, {"durasiSum": 0, "durasiCnt": 0})
    avg_ms = int(rs["durasiSum"] / rs["durasiCnt"]) if rs["durasiCnt"] > 0 else 0
    jadwal.append({
        "id": jid,
        "nama": name or jid,
        "enabled": bool(enabled),
        "jadwal": desc or "",
        "statusTerakhir": last_st or "idle",
        "errorTerakhir": (last_err or "")[:180],
        "runCount": int(run_cnt or 0),
        "lastRunAt": last_at,
        "nextRunAt": next_at,
        "durasiRataMs": avg_ms,
    })

persen_sukses = round((total_sukses / total_jalan) * 100) if total_jalan > 0 else 100

# 5. Top percakapan terpadat (7 hari)
top_conv = []
for cid, cnts in conv_counts.items():
    m = conv_meta.get(cid)
    if not m:
        continue
    top_conv.append({
        "id": cid,
        "judul": m["judul"],
        "agentId": m["agentId"],
        "modelId": m["modelId"],
        "pesan": cnts["pesan"],
        "langkahAlat": cnts["langkahAlat"],
        "diubah": m["diubah"],
    })
top_conv.sort(key=lambda x: (x["langkahAlat"] + x["pesan"] * 3, x["diubah"]), reverse=True)

print(json.dumps({
    "harian": harian,
    "agen": agen,
    "cron": {
        "aktif": aktif,
        "totalJadwal": len(jadwal),
        "totalJalan": total_jalan,
        "sukses": total_sukses,
        "gagal": total_gagal,
        "tingkatSuksesPersen": persen_sukses,
        "jadwal": jadwal[:20],
    },
    "topPercakapan": top_conv[:15],
}, ensure_ascii=False))
con.close()
`;

const emptyDbSnapshot = (): DbStatistikSnapshot => ({
  harian: {},
  agen: [],
  cron: { aktif: 0, totalJadwal: 0, totalJalan: 0, sukses: 0, gagal: 0, tingkatSuksesPersen: 100, jadwal: [] },
  topPercakapan: [],
});

const dbCache = new Map<string, { at: number; data: DbStatistikSnapshot }>();

export async function bacaStatistikDbReadOnly(dataDir: string, hari: number): Promise<DbStatistikSnapshot> {
  const candidates = DB_CANDIDATES.map((name) => path.join(dataDir, name));
  const existsFlags = await Promise.all(
    candidates.map((p) =>
      fs
        .access(p)
        .then(() => true)
        .catch(() => false)
    )
  );
  const dbPath = candidates.find((_, idx) => existsFlags[idx]) ?? '';
  if (!dbPath) {
    return emptyDbSnapshot();
  }

  const key = `${path.resolve(dataDir)}:${hari}`;
  const cached = dbCache.get(key);
  if (cached && Date.now() - cached.at < DB_CACHE_TTL_MS) {
    return cached.data;
  }

  try {
    const { stdout } = await execFileAsync('python3', ['-c', PY_READ_STATS_SCRIPT, dbPath, String(hari)], {
      timeout: 5000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout) as DbStatistikSnapshot;
    dbCache.set(key, { at: Date.now(), data: parsed });
    return parsed;
  } catch {
    return cached?.data ?? emptyDbSnapshot();
  }
}

export async function bangunRingkasanStatistik(
  dataDir: string,
  hariRaw: number,
  cronAutoStats?: CronAutoApproveStats,
  nowMs: number = Date.now()
) {
  const hari = Math.max(7, Math.min(Number.isFinite(hariRaw) ? Math.trunc(hariRaw) : 14, 30));
  const [store, db] = await Promise.all([bacaStatistikStore(dataDir), bacaStatistikDbReadOnly(dataDir, hari)]);

  const hariIni = hitungTotalHari(store, nowMs);
  const bulanIni = hitungTotalBulan(store, nowMs);

  // Bangun array tren N hari (lama → baru) menggabungkan token terukur + aktivitas DB
  const trenHarian: Array<{
    day: string;
    tokens: number;
    cost: number;
    turns: number;
    pesan: number;
    langkahAlat: number;
  }> = [];
  const base = new Date(nowMs);
  let totalPesan7Hari = 0;
  let totalAlat7Hari = 0;
  for (let i = hari - 1; i >= 0; i--) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i, 12);
    const day = kunciHariLokal(d.getTime());
    const tk = store.days[day] ?? emptyBucket();
    const act = db.harian[day] ?? { pesan: 0, langkahAlat: 0, pemikiran: 0 };
    if (i < 7) {
      totalPesan7Hari += act.pesan;
      totalAlat7Hari += act.langkahAlat;
    }
    trenHarian.push({
      day,
      tokens: tk.tokens,
      cost: tk.cost,
      turns: tk.turns,
      pesan: act.pesan,
      langkahAlat: act.langkahAlat,
    });
  }

  // Gabungkan statistik agen (DB kesehatan + token terukur bila ada)
  const agenMap = new Map<
    string,
    DbAgenInfo & { tokens: number; cost: number; turns: number; modelId: string }
  >();
  for (const ag of db.agen) {
    const tk = store.agents[ag.nama];
    agenMap.set(ag.nama, {
      ...ag,
      tokens: tk?.tokens ?? 0,
      cost: tk?.cost ?? 0,
      turns: tk?.turns ?? 0,
      modelId: tk?.modelId ?? '',
    });
  }
  for (const tk of Object.values(store.agents)) {
    if (agenMap.has(tk.agentName)) continue;
    agenMap.set(tk.agentName, {
      id: tk.agentName,
      nama: tk.agentName,
      status: 'unknown',
      latensiMs: 0,
      terakhirSukses: null,
      terakhirGagal: null,
      pesan7Hari: 0,
      alat7Hari: 0,
      tokens: tk.tokens,
      cost: tk.cost,
      turns: tk.turns,
      modelId: tk.modelId,
    });
  }
  const daftarAgen = Array.from(agenMap.values()).toSorted(
    (a, b) =>
      b.tokens - a.tokens ||
      b.alat7Hari + b.pesan7Hari * 3 - (a.alat7Hari + a.pesan7Hari * 3) ||
      a.nama.localeCompare(b.nama)
  );

  // Distribusi per model
  const modelList = Object.entries(store.models)
    .map(([modelId, v]) => ({ modelId, tokens: v.tokens, cost: v.cost, turns: v.turns }))
    .toSorted((a, b) => b.tokens - a.tokens || b.turns - a.turns)
    .slice(0, 8);

  // Gabungkan Top Percakapan (token terukur + aktivitas DB)
  const topMap = new Map<
    string,
    {
      id: string;
      judul: string;
      agentName: string;
      modelId: string;
      tokens: number;
      cost: number;
      turns: number;
      pesan: number;
      langkahAlat: number;
      diubah: number;
    }
  >();

  for (const c of db.topPercakapan) {
    const ag = db.agen.find((a) => a.id === c.agentId);
    topMap.set(c.id, {
      id: c.id,
      judul: c.judul,
      agentName: ag?.nama ?? '',
      modelId: c.modelId,
      tokens: 0,
      cost: 0,
      turns: 0,
      pesan: c.pesan,
      langkahAlat: c.langkahAlat,
      diubah: c.diubah,
    });
  }
  for (const [cid, c] of Object.entries(store.convs)) {
    const ada = topMap.get(cid);
    if (ada) {
      ada.tokens = c.total.tokens;
      ada.cost = c.total.cost;
      ada.turns = c.total.turns;
      if (c.name) ada.judul = c.name;
      if (c.agentName) ada.agentName = c.agentName;
      if (c.modelId) ada.modelId = c.modelId;
    } else if (c.total.tokens > 0 || c.total.cost > 0) {
      topMap.set(cid, {
        id: cid,
        judul: c.name || cid.slice(0, 8),
        agentName: c.agentName,
        modelId: c.modelId,
        tokens: c.total.tokens,
        cost: c.total.cost,
        turns: c.total.turns,
        pesan: 0,
        langkahAlat: 0,
        diubah: c.updatedAt,
      });
    }
  }
  const topPercakapan = Array.from(topMap.values())
    .toSorted(
      (a, b) =>
        b.tokens - a.tokens ||
        b.langkahAlat + b.pesan * 3 - (a.langkahAlat + a.pesan * 3) ||
        b.diubah - a.diubah
    )
    .slice(0, 10);

  return {
    ok: true,
    hari,
    diperbarui: nowMs,
    currency: store.currency || 'USD',
    token: {
      hariIni,
      bulanIni,
      batas: store.batas,
      perModel: modelList,
    },
    aktivitas7Hari: {
      pesan: totalPesan7Hari,
      langkahAlat: totalAlat7Hari,
      total: totalPesan7Hari + totalAlat7Hari,
    },
    trenHarian,
    agen: {
      online: daftarAgen.filter((a) => a.status === 'online').length,
      total: daftarAgen.length,
      daftar: daftarAgen,
    },
    cron: {
      ...db.cron,
      totalAutoIzin: cronAutoStats?.totalAutoApproved ?? 0,
      riwayatAutoIzin: cronAutoStats?.recentApprovals?.slice(0, 10) ?? [],
    },
    topPercakapan,
  };
}

// ---------------------------------------------------------------- HTTP Handler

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

export async function layaniStatistikApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  backendPort: number,
  dataDir: string,
  getCronAutoStats?: () => CronAutoApproveStats
): Promise<void> {
  if (!(await sudahMasuk(req, backendPort))) {
    kirimJson(res, 401, { ok: false, error: 'PERLU_MASUK' });
    return;
  }

  const sub = url.pathname.slice(STATISTIK_API_PREFIX.length);

  if (req.method === 'GET' && sub === 'ringkasan') {
    const hari = Number(url.searchParams.get('hari') || '14');
    try {
      const data = await bangunRingkasanStatistik(dataDir, hari, getCronAutoStats?.());
      kirimJson(res, 200, data);
    } catch {
      kirimJson(res, 500, { ok: false, error: 'STATISTIK_GAGAL' });
    }
    return;
  }

  if (req.method === 'POST' && sub === 'catat') {
    let body: Record<string, unknown>;
    try {
      body = await bacaJsonBody(req);
    } catch {
      kirimJson(res, 400, { ok: false, error: 'JSON_TIDAK_VALID' });
      return;
    }
    const hasil = await catatPemakaianServer(dataDir, body as unknown as CatatPemakaianPayload);
    kirimJson(res, hasil.ok ? 200 : 400, hasil);
    return;
  }

  if (req.method === 'POST' && sub === 'batas') {
    let body: Record<string, unknown>;
    try {
      body = await bacaJsonBody(req);
    } catch {
      kirimJson(res, 400, { ok: false, error: 'JSON_TIDAK_VALID' });
      return;
    }
    const store = await bacaStatistikStore(dataDir);
    store.batas = {
      dailyTokens: angkaAman(body.dailyTokens),
      monthlyTokens: angkaAman(body.monthlyTokens),
      dailyCost: angkaAman(body.dailyCost),
      monthlyCost: angkaAman(body.monthlyCost),
      notifAktif: typeof body.notifAktif === 'boolean' ? body.notifAktif : store.batas.notifAktif,
    };
    // Reset penanda peringatan agar batas baru bisa memicu notifikasi segar
    store.alerted = [];
    await simpanStatistikStore(dataDir, store);
    kirimJson(res, 200, { ok: true, batas: store.batas });
    return;
  }

  if (req.method === 'POST' && sub === 'reset') {
    const store = await bacaStatistikStore(dataDir);
    const fresh = emptyStatistikStore();
    fresh.batas = store.batas;
    await simpanStatistikStore(dataDir, fresh);
    kirimJson(res, 200, { ok: true });
    return;
  }

  kirimJson(res, 404, { ok: false, error: 'TIDAK_DITEMUKAN' });
}

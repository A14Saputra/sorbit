/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Buku catatan pemakaian token & biaya (Sorbit).
 *
 * Datanya berasal dari laporan agent (frame `acp_context_usage`), dicatat di
 * peramban ini (localStorage) hanya selama Sorbit terbuka. Logika murni di file
 * ini tidak menyentuh DOM kecuali load/save, supaya mudah dites.
 *
 * - Token per giliran: input_tokens + output_tokens dari `_meta` (laporan akhir giliran).
 * - Biaya: selisih biaya kumulatif sesi yang dilaporkan agent.
 * - Kalau agent/penyedia tidak melaporkan angka, bagian itu tetap 0 (tidak ditebak).
 */

export type UsageBucket = { input: number; output: number; tokens: number; cost: number; turns: number };

export type ConversationUsage = {
  name?: string;
  currency: string;
  lastCost: number;
  lastKey: string;
  updatedAt: number;
  total: UsageBucket;
};

export type UsageBudget = {
  dailyTokens: number;
  monthlyTokens: number;
  dailyCost: number;
  monthlyCost: number;
};

export type UsageLedger = {
  v: 1;
  currency: string;
  days: Record<string, UsageBucket>;
  convs: Record<string, ConversationUsage>;
  budget: UsageBudget;
  alerted: string[];
};

export type UsageFrame = {
  used: number;
  cost?: { amount: number; currency: string };
  _meta?: Record<string, unknown>;
};

const STORAGE_KEY = 'sorbit.usageLedger.v1';
export const USAGE_UPDATED_EVENT = 'sorbit-usage-updated';
const MAX_DAYS = 400;
const MAX_CONVERSATIONS = 200;

export const emptyBucket = (): UsageBucket => ({ input: 0, output: 0, tokens: 0, cost: 0, turns: 0 });

export const emptyLedger = (): UsageLedger => ({
  v: 1,
  currency: 'USD',
  days: {},
  convs: {},
  budget: { dailyTokens: 0, monthlyTokens: 0, dailyCost: 0, monthlyCost: 0 },
  alerted: [],
});

const pad = (n: number): string => String(n).padStart(2, '0');

/** Kunci hari lokal: YYYY-MM-DD. */
export const dayKey = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Kunci bulan lokal: YYYY-MM. */
export const monthKey = (ms: number): string => dayKey(ms).slice(0, 7);

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

const addTo = (bucket: UsageBucket, input: number, output: number, cost: number, turn: boolean): void => {
  bucket.input += input;
  bucket.output += output;
  bucket.tokens += input + output;
  bucket.cost += cost;
  if (turn) bucket.turns += 1;
};

export type UsageDelta = {
  input: number;
  output: number;
  cost: number;
  currency: string;
  countedTurn: boolean;
  dedupKey: string;
};

/**
 * Catat satu frame pemakaian. Mengembalikan ledger yang sama (diubah di tempat),
 * apakah ada sesuatu yang dicatat, serta delta terukur untuk disinkronkan ke server.
 */
export const recordFrame = (
  ledger: UsageLedger,
  conversationId: string,
  frame: UsageFrame,
  now: number,
  name?: string
): { ledger: UsageLedger; recorded: boolean; delta?: UsageDelta } => {
  const meta = frame._meta ?? {};
  const hasBreakdown = isNumber(meta.input_tokens) || isNumber(meta.output_tokens);
  const input = isNumber(meta.input_tokens) ? meta.input_tokens : 0;
  const output = isNumber(meta.output_tokens) ? meta.output_tokens : 0;
  const costAmount = frame.cost && isNumber(frame.cost.amount) ? frame.cost.amount : null;
  const currency = frame.cost?.currency || ledger.currency || 'USD';

  const entry: ConversationUsage = ledger.convs[conversationId] ?? {
    currency,
    lastCost: 0,
    lastKey: '',
    updatedAt: now,
    total: emptyBucket(),
  };

  // Biaya: selisih dari biaya kumulatif sebelumnya. Kalau turun, anggap sesi baru.
  let costDelta = 0;
  if (costAmount !== null) {
    costDelta = costAmount >= entry.lastCost ? costAmount - entry.lastCost : costAmount;
    entry.lastCost = costAmount;
    entry.currency = currency;
  }

  // Token: hanya dari laporan akhir giliran, dengan penjaga duplikat.
  let tokensInput = 0;
  let tokensOutput = 0;
  let counted = false;
  if (hasBreakdown) {
    const key = `${frame.used}|${input}|${output}|${costAmount ?? ''}`;
    if (key !== entry.lastKey) {
      entry.lastKey = key;
      tokensInput = input;
      tokensOutput = output;
      counted = true;
    }
  }

  if (!counted && costDelta <= 0) {
    if (name && entry.name !== name) entry.name = name;
    ledger.convs[conversationId] = entry;
    return { ledger, recorded: false };
  }

  const today = dayKey(now);
  const bucket = ledger.days[today] ?? emptyBucket();
  addTo(bucket, tokensInput, tokensOutput, costDelta, counted);
  ledger.days[today] = bucket;
  addTo(entry.total, tokensInput, tokensOutput, costDelta, counted);
  entry.updatedAt = now;
  if (name) entry.name = name;
  ledger.convs[conversationId] = entry;
  if (costAmount !== null) ledger.currency = currency;

  prune(ledger);
  return {
    ledger,
    recorded: true,
    delta: {
      input: tokensInput,
      output: tokensOutput,
      cost: costDelta,
      currency,
      countedTurn: counted,
      dedupKey: `${frame.used}|${tokensInput}|${tokensOutput}|${costAmount ?? ''}|${Math.trunc(now / 1000)}`,
    },
  };
};

const prune = (ledger: UsageLedger): void => {
  const dayKeys = Object.keys(ledger.days).toSorted();
  if (dayKeys.length > MAX_DAYS) {
    for (const k of dayKeys.slice(0, dayKeys.length - MAX_DAYS)) delete ledger.days[k];
  }
  const convIds = Object.keys(ledger.convs);
  if (convIds.length > MAX_CONVERSATIONS) {
    const sorted = convIds.toSorted((a, b) => ledger.convs[a].updatedAt - ledger.convs[b].updatedAt);
    for (const id of sorted.slice(0, convIds.length - MAX_CONVERSATIONS)) delete ledger.convs[id];
  }
};

/** Total hari ini (menurut `now`). */
export const todayTotal = (ledger: UsageLedger, now: number): UsageBucket =>
  ledger.days[dayKey(now)] ?? emptyBucket();

/** Total bulan berjalan (menurut `now`). */
export const monthTotal = (ledger: UsageLedger, now: number): UsageBucket => {
  const prefix = monthKey(now);
  const total = emptyBucket();
  for (const [k, b] of Object.entries(ledger.days)) {
    if (k.startsWith(prefix)) {
      total.input += b.input;
      total.output += b.output;
      total.tokens += b.tokens;
      total.cost += b.cost;
      total.turns += b.turns;
    }
  }
  return total;
};

/** Data N hari terakhir (termasuk hari ini), urut lama ke baru. Hari kosong tetap ada. */
export const lastDays = (ledger: UsageLedger, n: number, now: number): Array<{ day: string; bucket: UsageBucket }> => {
  const result: Array<{ day: string; bucket: UsageBucket }> = [];
  const base = new Date(now);
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i, 12);
    const key = dayKey(d.getTime());
    result.push({ day: key, bucket: ledger.days[key] ?? emptyBucket() });
  }
  return result;
};

/** Percakapan teratas menurut total token (lalu biaya). */
export const topConversations = (
  ledger: UsageLedger,
  limit: number
): Array<{ id: string; entry: ConversationUsage }> =>
  Object.entries(ledger.convs)
    .filter(([, e]) => e.total.tokens > 0 || e.total.cost > 0)
    .toSorted(([, a], [, b]) => b.total.tokens - a.total.tokens || b.total.cost - a.total.cost)
    .slice(0, limit)
    .map(([id, entry]) => ({ id, entry }));

const fmt = (n: number): string => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 4 }).format(n);

/**
 * Cek batas dan kembalikan pesan peringatan baru (tiap batas hanya sekali per hari/bulan).
 * Memperbarui `ledger.alerted`.
 */
export const checkBudget = (ledger: UsageLedger, now: number): string[] => {
  const today = dayKey(now);
  const month = monthKey(now);
  const day = todayTotal(ledger, now);
  const mon = monthTotal(ledger, now);
  const b = ledger.budget;
  const cur = ledger.currency || 'USD';

  const checks: Array<{ flag: string; over: boolean; text: string }> = [
    {
      flag: `d:${today}:tokens`,
      over: b.dailyTokens > 0 && day.tokens >= b.dailyTokens,
      text: `Token hari ini sudah ${fmt(day.tokens)} dari batas ${fmt(b.dailyTokens)}.`,
    },
    {
      flag: `d:${today}:cost`,
      over: b.dailyCost > 0 && day.cost >= b.dailyCost,
      text: `Biaya hari ini sudah ${cur} ${fmt(day.cost)} dari batas ${cur} ${fmt(b.dailyCost)}.`,
    },
    {
      flag: `m:${month}:tokens`,
      over: b.monthlyTokens > 0 && mon.tokens >= b.monthlyTokens,
      text: `Token bulan ini sudah ${fmt(mon.tokens)} dari batas ${fmt(b.monthlyTokens)}.`,
    },
    {
      flag: `m:${month}:cost`,
      over: b.monthlyCost > 0 && mon.cost >= b.monthlyCost,
      text: `Biaya bulan ini sudah ${cur} ${fmt(mon.cost)} dari batas ${cur} ${fmt(b.monthlyCost)}.`,
    },
  ];

  const messages: string[] = [];
  for (const c of checks) {
    if (c.over && !ledger.alerted.includes(c.flag)) {
      ledger.alerted.push(c.flag);
      messages.push(`Peringatan pemakaian: ${c.text}`);
    }
  }
  // Buang penanda lama (selain hari/bulan ini) supaya tidak membengkak.
  ledger.alerted = ledger.alerted.filter((f) => f.includes(today) || f.includes(month));
  return messages;
};

/* ---------------- Penyimpanan ---------------- */

export const loadLedger = (): UsageLedger => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyLedger();
    const parsed = JSON.parse(raw) as Partial<UsageLedger>;
    if (!parsed || parsed.v !== 1) return emptyLedger();
    const base = emptyLedger();
    return {
      ...base,
      ...parsed,
      budget: { ...base.budget, ...parsed.budget },
      days: parsed.days ?? {},
      convs: parsed.convs ?? {},
      alerted: Array.isArray(parsed.alerted) ? parsed.alerted : [],
    };
  } catch {
    return emptyLedger();
  }
};

export const saveLedger = (ledger: UsageLedger): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ledger));
    window.dispatchEvent(new Event(USAGE_UPDATED_EVENT));
  } catch {
    // penyimpanan penuh atau tidak tersedia: abaikan
  }
};

export const resetLedger = (): void => {
  const fresh = emptyLedger();
  const old = loadLedger();
  fresh.budget = old.budget; // batas yang sudah diatur dipertahankan
  saveLedger(fresh);
};

/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, it, expect } from 'vitest';
import {
  checkBudget,
  emptyLedger,
  lastDays,
  monthTotal,
  recordFrame,
  todayTotal,
  topConversations,
} from '@/renderer/utils/usage/usageLedger';

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

const frame = (used: number, input: number, output: number, cost?: number) => ({
  used,
  cost: cost === undefined ? undefined : { amount: cost, currency: 'USD' },
  _meta: { input_tokens: input, output_tokens: output },
});

describe('recordFrame', () => {
  it('mencatat token giliran dan selisih biaya kumulatif', () => {
    const l = emptyLedger();
    const t = at(2026, 12, 16);
    expect(recordFrame(l, 'c1', frame(1000, 800, 200, 0.01), t, 'Tes').recorded).toBe(true);
    recordFrame(l, 'c1', frame(1500, 1200, 300, 0.025), t + 1000);
    const day = todayTotal(l, t);
    expect(day.tokens).toBe(2500);
    expect(day.turns).toBe(2);
    expect(day.cost).toBeCloseTo(0.025, 6);
    expect(l.convs.c1.name).toBe('Tes');
  });

  it('tidak menghitung dobel frame yang sama', () => {
    const l = emptyLedger();
    const t = at(2026, 12, 16);
    recordFrame(l, 'c1', frame(1000, 800, 200, 0.01), t);
    const again = recordFrame(l, 'c1', frame(1000, 800, 200, 0.01), t + 500);
    expect(again.recorded).toBe(false);
    expect(todayTotal(l, t).tokens).toBe(1000);
  });

  it('frame tengah giliran (tanpa rincian) hanya menambah biaya', () => {
    const l = emptyLedger();
    const t = at(2026, 12, 16);
    const r = recordFrame(l, 'c1', { used: 500, cost: { amount: 0.02, currency: 'USD' } }, t);
    expect(r.recorded).toBe(true);
    const day = todayTotal(l, t);
    expect(day.tokens).toBe(0);
    expect(day.turns).toBe(0);
    expect(day.cost).toBeCloseTo(0.02, 6);
  });

  it('tanpa token maupun biaya tidak mencatat apa pun', () => {
    const l = emptyLedger();
    expect(recordFrame(l, 'c1', { used: 100 }, at(2026, 12, 16)).recorded).toBe(false);
    expect(Object.keys(l.days)).toHaveLength(0);
  });

  it('biaya yang turun dianggap sesi baru', () => {
    const l = emptyLedger();
    const t = at(2026, 12, 16);
    recordFrame(l, 'c1', frame(1, 10, 10, 0.5), t);
    recordFrame(l, 'c1', frame(2, 10, 10, 0.1), t + 1000);
    expect(todayTotal(l, t).cost).toBeCloseTo(0.6, 6);
  });
});

describe('ringkasan', () => {
  it('menjumlah per bulan dan memberi 14 hari dengan hari kosong', () => {
    const l = emptyLedger();
    recordFrame(l, 'a', frame(1, 100, 50), at(2026, 12, 3));
    recordFrame(l, 'a', frame(2, 200, 50), at(2026, 12, 16));
    recordFrame(l, 'a', frame(3, 400, 100), at(2026, 11, 30));
    const now = at(2026, 12, 16);
    expect(monthTotal(l, now).tokens).toBe(400);
    const days = lastDays(l, 14, now);
    expect(days).toHaveLength(14);
    expect(days[13].day).toBe('2026-12-16');
    expect(days[13].bucket.tokens).toBe(250);
    // 14 hari termasuk hari ini: jendela dimulai 3 Des
    expect(days[0].day).toBe('2026-12-03');
    expect(days[0].bucket.tokens).toBe(150);
    expect(days[5].bucket.tokens).toBe(0);
  });

  it('mengurutkan percakapan menurut token', () => {
    const l = emptyLedger();
    const t = at(2026, 12, 16);
    recordFrame(l, 'kecil', frame(1, 10, 10), t, 'Kecil');
    recordFrame(l, 'besar', frame(2, 900, 100), t, 'Besar');
    expect(topConversations(l, 5).map((x) => x.id)).toEqual(['besar', 'kecil']);
  });
});

describe('checkBudget', () => {
  it('memberi peringatan sekali per batas', () => {
    const l = emptyLedger();
    l.budget.dailyTokens = 1000;
    const t = at(2026, 12, 16);
    recordFrame(l, 'c', frame(1, 800, 300), t);
    expect(checkBudget(l, t)).toHaveLength(1);
    recordFrame(l, 'c', frame(2, 100, 100), t + 1000);
    expect(checkBudget(l, t + 1000)).toHaveLength(0);
  });

  it('batas 0 berarti mati', () => {
    const l = emptyLedger();
    const t = at(2026, 12, 16);
    recordFrame(l, 'c', frame(1, 999999, 999999, 99), t);
    expect(checkBudget(l, t)).toHaveLength(0);
  });
});

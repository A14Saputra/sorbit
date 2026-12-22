import { describe, expect, it } from 'vitest';
import {
  computeQuotaBars,
  formatBiaya,
  formatDurasiSingkat,
  formatTokenRingkas,
  formatWaktuRelatif,
} from '@renderer/pages/statistik/statistikUtils';

describe('statistikUtils — Dasbor Token & Kuota', () => {
  it('memformat angka token, biaya, durasi, dan waktu relatif dengan bersih', () => {
    expect(formatTokenRingkas(0)).toBe('0');
    expect(formatTokenRingkas(850)).toBe('850');
    expect(formatTokenRingkas(184200)).toContain('184');
    expect(formatBiaya(0)).toBe('$0');
    expect(formatBiaya(1.25, 'USD')).toBe('$1.25');
    expect(formatDurasiSingkat(0)).toBe('—');
    expect(formatDurasiSingkat(75000)).toBe('1 mnt 15 dtk');
    expect(formatWaktuRelatif(1000, 1000 + 5 * 60_000)).toBe('5 mnt lalu');
    expect(formatWaktuRelatif(1000 + 2 * 3_600_000, 1000)).toBe('2 jam lagi');
  });

  it('menghitung progres batas kuota dan status warna (aman / waspada / terlampaui)', () => {
    const bars = computeQuotaBars(
      { input: 100_000, output: 100_000, tokens: 200_000, cost: 1.95, turns: 12 },
      { input: 1_000_000, output: 1_500_000, tokens: 2_500_000, cost: 10, turns: 120 },
      { dailyTokens: 400_000, monthlyTokens: 3_000_000, dailyCost: 2.0, monthlyCost: 0, notifAktif: true },
      'USD'
    );
    expect(bars).toHaveLength(3);
    expect(bars.find((b) => b.key === 'dailyTokens')?.status).toBe('aman'); // 50%
    expect(bars.find((b) => b.key === 'monthlyTokens')?.status).toBe('waspada'); // 83%
    expect(bars.find((b) => b.key === 'dailyCost')?.status).toBe('terlampaui'); // 98%
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildItemSubtitle,
  evaluatePasswordStrength,
  filterBrankasItems,
  formatAuditAction,
  formatCountdown,
  generateStrongPassword,
  primaryAgentRef,
  type BrankasItemRingkas,
} from '@renderer/pages/brankas/brankasUtils';

describe('brankasUtils — Brankas Sorbit v3', () => {
  it('menghasilkan sandi kuat dengan keempat kategori karakter dan panjang tepat', () => {
    const p20 = generateStrongPassword(20);
    expect(p20).toHaveLength(20);
    expect(/[a-z]/.test(p20)).toBe(true);
    expect(/[A-Z]/.test(p20)).toBe(true);
    expect(/\d/.test(p20)).toBe(true);
    expect(/[^a-zA-Z0-9]/.test(p20)).toBe(true);
    expect(evaluatePasswordStrength(p20).skor).toBe(4);
    expect(evaluatePasswordStrength('abc').skor).toBe(1);
    expect(evaluatePasswordStrength('').skor).toBe(0);
  });

  it('memformat hitung mundur MM:SS dengan aman', () => {
    expect(formatCountdown(900)).toBe('15:00');
    expect(formatCountdown(65)).toBe('01:05');
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(-10)).toBe('00:00');
  });

  it('menyaring entri berdasarkan tab, kata kunci, dan menempatkan favorit di paling atas', () => {
    const items: BrankasItemRingkas[] = [
      { id: '1', jenis: 'login', nama: 'GitHub', situs: 'github.com', pengguna: 'bos', favorit: false, isian: { sandi: 'vault_1_sandi' } },
      { id: '2', jenis: 'kunci', nama: 'OpenAI API', layanan: 'api.openai.com', akhir: '9f4a', favorit: true, isian: { nilai: 'vault_2_nilai' } },
      { id: '3', jenis: 'kartu', nama: 'Debit Utama', pemegang: 'Bos', akhir: '4242', kedaluwarsa: '08/29', favorit: false, isian: { nomor: 'vault_3_nomor' } },
      { id: '4', jenis: 'kontak', nama: 'Kontak Pribadi', email: 'bos@sorbit.id', telepon: '0812', favorit: false, isian: { email: 'vault_4_email' } },
    ];

    const semua = filterBrankasItems(items, 'semua', '');
    expect(semua[0].id).toBe('2'); // Favorit selalu paling atas

    const hanyaKunci = filterBrankasItems(items, 'kunci', 'openai');
    expect(hanyaKunci).toHaveLength(1);
    expect(buildItemSubtitle(hanyaKunci[0])).toBe('api.openai.com · •••• 9f4a');
    expect(primaryAgentRef(hanyaKunci[0])).toBe('vault_2_nilai');

    expect(buildItemSubtitle(items[2])).toBe('Bos · •••• 4242 · Berlaku 08/29');
    expect(formatAuditAction('kunci').judul).toContain('dikunci');
    expect(formatAuditAction('tolak-isi').judul).toContain('ditolak');
  });
});

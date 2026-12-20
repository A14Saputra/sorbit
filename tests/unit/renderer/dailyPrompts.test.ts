import { describe, expect, it } from 'vitest';
import { pickFreshDailyPrompts, SORBIT_PROMPT_GROUPS } from '@/renderer/utils/chat/dailyPrompts';

function buatMemStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe('dailyPrompts', () => {
  it('memilih 3 instruksi unik dari kategori berbeda', () => {
    const storage = buatMemStorage();
    const hasil = pickFreshDailyPrompts({ count: 3, storage });
    expect(hasil).toHaveLength(3);
    expect(new Set(hasil).size).toBe(3);

    const kategoriTerpakai = hasil.map(
      (p) => SORBIT_PROMPT_GROUPS.find((g) => g.prompts.includes(p))?.category
    );
    expect(new Set(kategoriTerpakai).size).toBe(3);
  });

  it('menghindari pengulangan instruksi yang sama saat refresh berikutnya', () => {
    const storage = buatMemStorage();
    const pertama = pickFreshDailyPrompts({ count: 3, storage });
    const kedua = pickFreshDailyPrompts({ count: 3, storage });

    expect(kedua).toHaveLength(3);
    const irisan = kedua.filter((p) => pertama.includes(p));
    expect(irisan).toHaveLength(0);
  });

  it('tetap menghormati daftar prompt asisten kustom jika jumlahnya <= 3', () => {
    const custom = ['Prompt A', 'Prompt B'];
    const hasil = pickFreshDailyPrompts({ count: 3, customPool: custom, storage: buatMemStorage() });
    expect(hasil).toEqual(custom);
  });
});

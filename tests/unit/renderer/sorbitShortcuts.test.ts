import { describe, it, expect } from 'vitest';
import {
  buatIdShortcut,
  DEFAULT_SORBIT_SHORTCUTS,
  loadSorbitShortcuts,
  resetSorbitShortcuts,
  saveSorbitShortcuts,
} from '@/renderer/utils/chat/sorbitShortcuts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe('sorbitShortcuts', () => {
  it('mengembalikan pintasan bawaan saat penyimpanan masih kosong', () => {
    const store = createMemoryStorage();
    const list = loadSorbitShortcuts(store);
    expect(list.length).toBe(DEFAULT_SORBIT_SHORTCUTS.length);
    expect(list[0].label).toBe('Pindai Proyek');
  });

  it('menyimpan, memuat ulang, memvalidasi, dan mereset pintasan kustom', () => {
    const store = createMemoryStorage();
    const id = buatIdShortcut('Cek Balasan Klien');
    saveSorbitShortcuts(
      [
        { id, label: 'Cek Balasan Klien', prompt: 'Jalankan sorbit-cek-proyek', autoSend: true },
        { id: 'kosong', label: '   ', prompt: 'invalid', autoSend: false },
      ],
      store
    );

    const loaded = loadSorbitShortcuts(store);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].label).toBe('Cek Balasan Klien');
    expect(loaded[0].autoSend).toBe(true);

    const reset = resetSorbitShortcuts(store);
    expect(reset.length).toBe(DEFAULT_SORBIT_SHORTCUTS.length);
  });
});

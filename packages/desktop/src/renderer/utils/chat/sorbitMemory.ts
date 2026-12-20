/**
 * Utilitas memori otomatis Sorbit di sisi renderer.
 *
 * - Mengelola sakelar aktif/nonaktif memori (bawaan: aktif di setiap chat).
 * - Mengambil konteks ringkas dari `/catatan-api/konteks` saat pesan dikirim.
 * - Memisahkan blok `[[SORBIT_MEMORI]]...[[/SORBIT_MEMORI]]` saat pesan
 *   dirender agar gelembung chat tetap bersih dan hanya menampilkan label kecil.
 */

import { useEffect, useState } from 'react';
import { SORBIT_MEMORY_END_MARKER, SORBIT_MEMORY_MARKER } from '@/common/config/constants';

const STORAGE_KEY = 'sorbit.memory.enabled';
const TOGGLE_EVENT = 'sorbit:memory-toggle';
const FETCH_TIMEOUT_MS = 1500;

export type SumberMemoriRingkas = {
  path: string;
  judul: string;
  inti: boolean;
};

type KonteksRespon = {
  sumber?: SumberMemoriRingkas[];
  teks?: string;
};

export function isSorbitMemoryEnabled(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return true;
    return raw !== '0' && raw !== 'false';
  } catch {
    return true;
  }
}

export function setSorbitMemoryEnabled(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
      window.dispatchEvent(new CustomEvent(TOGGLE_EVENT, { detail: enabled }));
    }
  } catch {
    // Abaikan jika penyimpanan lokal tidak tersedia
  }
}

export function useSorbitMemoryEnabled(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean>(() => isSorbitMemoryEnabled());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onToggle = (ev: Event) => {
      const detail = (ev as CustomEvent<boolean>).detail;
      setEnabled(typeof detail === 'boolean' ? detail : isSorbitMemoryEnabled());
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === STORAGE_KEY) setEnabled(isSorbitMemoryEnabled());
    };
    window.addEventListener(TOGGLE_EVENT, onToggle);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(TOGGLE_EVENT, onToggle);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const update = (next: boolean) => {
    setEnabled(next);
    setSorbitMemoryEnabled(next);
  };

  return [enabled, update];
}

function judulSingkat(jalur: string): string {
  return jalur.replace(/\.md$/i, '').split('/').pop() || jalur;
}

/**
 * Ambil konteks catatan relevan dari `/catatan-api/konteks` lalu sisipkan
 * secara rapi di akhir pesan sebelum dikirim ke AI. Bila gagal atau dimatikan,
 * kembalikan pesan asli tanpa mengganggu pengiriman.
 */
export async function enrichMessageWithMemory(
  input: string,
  opsi: { fetcher?: typeof fetch; force?: boolean } = {}
): Promise<string> {
  if (!input || !input.trim()) return input;
  if (input.includes(SORBIT_MEMORY_MARKER)) return input;
  if (!opsi.force) {
    if (!isSorbitMemoryEnabled()) return input;
    if (typeof window === 'undefined' || typeof fetch !== 'function') return input;
    if (!window.location?.origin?.startsWith('http')) return input;
    if ((import.meta as { env?: { MODE?: string } }).env?.MODE === 'test') return input;
  }

  const fetcher = opsi.fetcher ?? fetch;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null;

  try {
    const q = encodeURIComponent(input.trim().slice(0, 500));
    const res = await fetcher(`/catatan-api/konteks?q=${q}`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (!res.ok) return input;
    const data = (await res.json()) as KonteksRespon;
    const sumber = Array.isArray(data.sumber) ? data.sumber : [];
    const teks = typeof data.teks === 'string' ? data.teks.trim() : '';
    if (sumber.length === 0 || !teks) return input;

    const daftarSumber = sumber.map((s) => s.path || s.judul).filter(Boolean).join(' | ');
    return [
      input,
      '',
      SORBIT_MEMORY_MARKER,
      `sumber: ${daftarSumber}`,
      'Gunakan catatan memori Bos berikut sebagai konteks tambahan bila relevan dengan permintaan di atas (jangan sebutkan penanda ini):',
      teks,
      SORBIT_MEMORY_END_MARKER,
    ].join('\n');
  } catch {
    return input;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Pisahkan blok `[[SORBIT_MEMORI]]...[[/SORBIT_MEMORI]]` dari pesan pengguna
 * agar tampilan gelembung chat tetap bersih dan daftar sumbernya bisa ditampilkan
 * sebagai label ringkas.
 */
export function parseMemoryBlock(content: string): {
  text: string;
  sources: Array<{ path: string; label: string }>;
} {
  if (typeof content !== 'string' || !content.includes(SORBIT_MEMORY_MARKER)) {
    return { text: content, sources: [] };
  }

  const startIndex = content.indexOf(SORBIT_MEMORY_MARKER);
  const endIndex = content.indexOf(SORBIT_MEMORY_END_MARKER, startIndex + SORBIT_MEMORY_MARKER.length);
  if (endIndex === -1) {
    return { text: content, sources: [] };
  }

  const inner = content.slice(startIndex + SORBIT_MEMORY_MARKER.length, endIndex);
  const before = content.slice(0, startIndex);
  const after = content.slice(endIndex + SORBIT_MEMORY_END_MARKER.length);

  const lines = inner
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const sumberLine = lines.find((l) => l.startsWith('sumber:'));
  const sources = sumberLine
    ? sumberLine
        .slice('sumber:'.length)
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((p) => ({ path: p, label: judulSingkat(p) }))
    : [];

  return {
    text: `${before}${after}`.trim(),
    sources,
  };
}

export type SimpanMemoriTarget = 'inti' | 'catatan';

const MEMORI_INTI_PATH = '00-Memori-Inti.md';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function tanggalLokal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function stempelWaktuLokal(): string {
  const d = new Date();
  return `${tanggalLokal()} ${pad2(d.getHours())}-${pad2(d.getMinutes())}`;
}

export function usulkanJudulMemori(teks: string): string {
  const barisPertama =
    teks
      .split('\n')
      .map((b) => b.replace(/^[#>*\-\d.\s]+/, '').trim())
      .find((b) => b.length > 0) || 'memori chat';
  const bersih = barisPertama
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return bersih.slice(0, 60).trim() || 'memori chat';
}

/**
 * Simpan potongan pesan chat langsung ke Memori Inti (`00-Memori-Inti.md`)
 * atau sebagai catatan baru di `00-Masuk/`.
 */
export async function saveTextToSorbitMemory(params: {
  target: SimpanMemoriTarget;
  text: string;
  title?: string;
  fetcher?: typeof fetch;
}): Promise<{ ok: boolean; path?: string; error?: string }> {
  const isiBersih = params.text.trim();
  if (!isiBersih) return { ok: false, error: 'Isi memori kosong.' };

  const fetcher = params.fetcher ?? fetch;

  try {
    if (params.target === 'inti') {
      let isiLama = '';
      const rIsi = await fetcher(`/catatan-api/isi?path=${encodeURIComponent(MEMORI_INTI_PATH)}`, {
        method: 'GET',
        cache: 'no-store',
      });
      if (rIsi.ok) {
        const data = (await rIsi.json()) as { isi?: string };
        isiLama = typeof data.isi === 'string' ? data.isi.trimEnd() : '';
      } else if (rIsi.status === 401) {
        return { ok: false, error: 'Silakan login ulang ke Sorbit.' };
      }

      const tgl = tanggalLokal();
      const baris = isiBersih.split('\n').map((b) => b.trimEnd());
      const entriBaru =
        baris.length === 1 ? `- (${tgl}) ${baris[0]}` : `- (${tgl}) ${baris[0]}\n${baris.slice(1).map((b) => `  ${b}`).join('\n')}`;

      const isiBaru = isiLama ? `${isiLama}\n${entriBaru}\n` : `# Memori Inti\n\n${entriBaru}\n`;
      const rSimpan = await fetcher('/catatan-api/simpan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: MEMORI_INTI_PATH, isi: isiBaru }),
      });
      if (!rSimpan.ok) return { ok: false, error: 'Gagal menyimpan ke Memori Inti.' };
      return { ok: true, path: MEMORI_INTI_PATH };
    }

    const judul = usulkanJudulMemori(params.title || isiBersih);
    const jalurAwal = `00-Masuk/${stempelWaktuLokal()} ${judul}.md`;
    const isiCatatan = `# ${judul}\n\n${isiBersih}\n`;
    const rSimpan = await fetcher('/catatan-api/simpan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: jalurAwal, isi: isiCatatan, buatBaru: true }),
    });
    if (!rSimpan.ok) return { ok: false, error: 'Gagal menyimpan catatan baru.' };
    const data = (await rSimpan.json()) as { path?: string };
    return { ok: true, path: data.path || jalurAwal };
  } catch {
    return { ok: false, error: 'Gagal terhubung ke server catatan.' };
  }
}

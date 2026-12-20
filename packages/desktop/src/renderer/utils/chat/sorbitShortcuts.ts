/**
 * Penyimpanan & pengelola Tombol Pintasan Aksi (1 ketuk) di Beranda Sorbit.
 * Disimpan lokal di browser (`localStorage`) agar mudah disesuaikan Bos
 * tanpa perlu restart layanan.
 */

export type SorbitShortcut = {
  id: string;
  label: string;
  prompt: string;
  autoSend: boolean;
};

const STORAGE_KEY = 'sorbit.quickShortcuts.v1';
const MAX_SHORTCUTS = 16;

export const DEFAULT_SORBIT_SHORTCUTS: SorbitShortcut[] = [
  {
    id: 'freelance-harian',
    label: 'Pindai Proyek',
    prompt:
      'Jalankan pemindai proyek freelance harian (/home/ubuntu/proyek/tim-freelance-coding/scripts/pindai-proyek-harian.py) dan tampilkan 1-3 kandidat terbaik hari ini lengkap dengan budget, skor peluang, dan saran bid.',
    autoSend: true,
  },
  {
    id: 'cek-vps',
    label: 'Cek VPS',
    prompt:
      'Periksa kondisi VPS Sorbit sekarang: status layanan aktif, pemakaian RAM dan disk, lalu laporkan ringkas apakah semuanya sehat.',
    autoSend: true,
  },
  {
    id: 'ringkas-link',
    label: 'Ringkas Link',
    prompt: 'Ringkas poin paling penting dan langkah praktis dari tautan atau teks berikut:\n',
    autoSend: false,
  },
  {
    id: 'ide-shorts',
    label: 'Ide Shorts',
    prompt: 'Buatkan 3 ide dan 1 draf naskah YouTube Shorts 30-50 detik yang menarik tentang topik berikut:\n',
    autoSend: false,
  },
  {
    id: 'rangkum-catatan',
    label: 'Rangkum Catatan',
    prompt:
      'Tinjau catatan terbaru saya di vault catatan Bos, lalu buat ringkasan singkat progres yang sedang berjalan dan 3 langkah prioritas hari ini.',
    autoSend: true,
  },
];

function validasiItem(raw: unknown): SorbitShortcut | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === 'string' && o.id.trim() ? o.id.trim() : '';
  const label = typeof o.label === 'string' && o.label.trim() ? o.label.trim().slice(0, 40) : '';
  const prompt = typeof o.prompt === 'string' && o.prompt.trim() ? o.prompt : '';
  if (!id || !label || !prompt) return null;
  return {
    id,
    label,
    prompt,
    autoSend: Boolean(o.autoSend),
  };
}

export function loadSorbitShortcuts(storage?: Pick<Storage, 'getItem'>): SorbitShortcut[] {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!store) return [...DEFAULT_SORBIT_SHORTCUTS];
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return [...DEFAULT_SORBIT_SHORTCUTS];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_SORBIT_SHORTCUTS];
    const valid = parsed.map(validasiItem).filter((x): x is SorbitShortcut => x !== null);
    return valid.length > 0 ? valid.slice(0, MAX_SHORTCUTS) : [...DEFAULT_SORBIT_SHORTCUTS];
  } catch {
    return [...DEFAULT_SORBIT_SHORTCUTS];
  }
}

export function saveSorbitShortcuts(
  shortcuts: SorbitShortcut[],
  storage?: Pick<Storage, 'setItem'>
): SorbitShortcut[] {
  const bersih = shortcuts
    .map(validasiItem)
    .filter((x): x is SorbitShortcut => x !== null)
    .slice(0, MAX_SHORTCUTS);
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    store?.setItem(STORAGE_KEY, JSON.stringify(bersih));
  } catch {
    // Abaikan bila penyimpanan lokal penuh/tidak tersedia
  }
  return bersih;
}

export function resetSorbitShortcuts(storage?: Pick<Storage, 'removeItem'>): SorbitShortcut[] {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    store?.removeItem(STORAGE_KEY);
  } catch {
    // Abaikan
  }
  return [...DEFAULT_SORBIT_SHORTCUTS];
}

export function buatIdShortcut(label: string): string {
  const dasar = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);
  return `${dasar || 'aksi'}-${Date.now().toString(36)}`;
}

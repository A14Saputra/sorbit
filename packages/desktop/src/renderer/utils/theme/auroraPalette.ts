/**
 * Palet warna tema aurora (Sorbit).
 * Disimpan di localStorage dan diterapkan sebagai atribut data-aurora pada <html>.
 * CSS-nya ada di styles/themes/aurora.css.
 */

export type AuroraPalette = 'aurora' | 'sunset' | 'rainbow';

export const AURORA_PALETTES: { id: AuroraPalette; label: string; swatch: string }[] = [
  { id: 'aurora', label: 'Aurora', swatch: 'linear-gradient(135deg, #60a5fa, #8b5cf6, #ec4899)' },
  { id: 'sunset', label: 'Sunset', swatch: 'linear-gradient(135deg, #8b5cf6, #ec4899, #fb923c)' },
  { id: 'rainbow', label: 'Multiwarna', swatch: 'linear-gradient(135deg, #3b82f6, #a855f7, #ec4899, #facc15)' },
];

const STORAGE_KEY = 'sorbit.auroraPalette';
const DEFAULT_PALETTE: AuroraPalette = 'aurora';

function isPalette(value: unknown): value is AuroraPalette {
  return AURORA_PALETTES.some((p) => p.id === value);
}

export function getAuroraPalette(): AuroraPalette {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return isPalette(saved) ? saved : DEFAULT_PALETTE;
  } catch {
    return DEFAULT_PALETTE;
  }
}

export function setAuroraPalette(palette: AuroraPalette): void {
  document.documentElement.setAttribute('data-aurora', palette);
  try {
    window.localStorage.setItem(STORAGE_KEY, palette);
  } catch {
    // penyimpanan tidak tersedia: palet tetap berlaku untuk sesi ini
  }
}

/** Panggil sekali saat aplikasi mulai. */
export function initAuroraPalette(): void {
  document.documentElement.setAttribute('data-aurora', getAuroraPalette());
}

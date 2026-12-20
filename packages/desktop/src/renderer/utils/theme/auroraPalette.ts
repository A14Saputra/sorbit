/**
 * Palet & wallpaper tema Galaxy Sorbit.
 * Disimpan di localStorage dan diterapkan sebagai atribut `data-aurora` pada `<html>`.
 * CSS-nya ada di styles/themes/aurora.css & styles/themes/galaxy.css.
 */

export type AuroraPalette = 'nebula' | 'amoled' | 'milkyway' | 'sunset' | 'rainbow';

export interface GalaxyThemeOption {
  id: AuroraPalette;
  label: string;
  shortLabel: string;
  description: string;
  swatch: string;
  wallpaper?: string;
  themeColor: string;
}

export const AURORA_PALETTES: GalaxyThemeOption[] = [
  {
    id: 'nebula',
    label: 'Deep Nebula Glass',
    shortLabel: 'Nebula',
    description: 'Nebula ungu-cyan lembut + kartu kaca gelap',
    swatch: 'linear-gradient(135deg, #22d3ee, #8b5cf6, #1e133b)',
    wallpaper: './wallpapers/galaxy-nebula.webp',
    themeColor: '#070b18',
  },
  {
    id: 'amoled',
    label: 'Cosmic AMOLED Aurora',
    shortLabel: 'AMOLED',
    description: 'Hitam pekat hemat baterai + pita aurora cyan-magenta',
    swatch: 'linear-gradient(135deg, #06b6d4, #c026d3, #03050a)',
    wallpaper: './wallpapers/galaxy-amoled.webp',
    themeColor: '#03050a',
  },
  {
    id: 'milkyway',
    label: 'Golden Milky Way',
    shortLabel: 'Milky Way',
    description: 'Biru malam Bima Sakti + sentuhan emas hangat',
    swatch: 'linear-gradient(135deg, #fbbf24, #d97706, #0b1630)',
    wallpaper: './wallpapers/galaxy-milkyway.webp',
    themeColor: '#060c1c',
  },
  {
    id: 'sunset',
    label: 'Aurora Sunset',
    shortLabel: 'Sunset',
    description: 'Gradien senja ungu-oranye tanpa gambar latar',
    swatch: 'linear-gradient(135deg, #8b5cf6, #ec4899, #fb923c)',
    themeColor: '#0f172a',
  },
  {
    id: 'rainbow',
    label: 'Aurora Multiwarna',
    shortLabel: 'Multiwarna',
    description: 'Gradien spektrum klasik Sorbit',
    swatch: 'linear-gradient(135deg, #3b82f6, #a855f7, #ec4899, #facc15)',
    themeColor: '#0f172a',
  },
];

export const GALAXY_CYCLE_ORDER: AuroraPalette[] = ['nebula', 'amoled', 'milkyway'];

const STORAGE_KEY = 'sorbit.auroraPalette';
const DEFAULT_PALETTE: AuroraPalette = 'nebula';

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  for (const fn of listeners) {
    fn();
  }
}

function isPalette(value: unknown): value is AuroraPalette {
  return AURORA_PALETTES.some((p) => p.id === value);
}

export function getPaletteOption(palette: AuroraPalette): GalaxyThemeOption {
  return AURORA_PALETTES.find((p) => p.id === palette) ?? AURORA_PALETTES[0];
}

export function getAuroraPalette(): AuroraPalette {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'aurora') return DEFAULT_PALETTE;
    return isPalette(saved) ? saved : DEFAULT_PALETTE;
  } catch {
    return DEFAULT_PALETTE;
  }
}

function syncThemeColorMeta(palette: AuroraPalette): void {
  if (typeof document === 'undefined') return;
  const theme = document.documentElement.getAttribute('data-theme');
  if (theme === 'light') return;
  const opt = getPaletteOption(palette);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', opt.themeColor);
  }
}

export function setAuroraPalette(palette: AuroraPalette): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-aurora', palette);
  }
  syncThemeColorMeta(palette);
  try {
    window.localStorage.setItem(STORAGE_KEY, palette);
  } catch {
    // penyimpanan tidak tersedia: palet tetap berlaku untuk sesi ini
  }
  notify();
}

export function cycleGalaxyPalette(): AuroraPalette {
  const current = getAuroraPalette();
  const idx = GALAXY_CYCLE_ORDER.indexOf(current);
  const next = GALAXY_CYCLE_ORDER[(idx + 1) % GALAXY_CYCLE_ORDER.length];
  setAuroraPalette(next);
  return next;
}

export function subscribeAuroraPalette(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Panggil sekali saat aplikasi mulai. */
export function initAuroraPalette(): void {
  const palette = getAuroraPalette();
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-aurora', palette);
  }
  syncThemeColorMeta(palette);
}

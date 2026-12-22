/**
 * Utilitas Brankas Sorbit v3:
 * - Tipe API Brankas
 * - Generator sandi kuat berbasis Web Crypto API
 * - Penilai kekuatan sandi
 * - Format hitung mundur auto-lock, label audit, & penyaring entri
 */

export type BrankasJenis = 'login' | 'kartu' | 'kunci' | 'kontak';
export type BrankasFilterTab = 'semua' | BrankasJenis;

export type BrankasStatus = {
  ada: boolean;
  terbuka: boolean;
  sesi_sah?: boolean;
  sisa_detik?: number;
  jumlah: number;
  pending: number;
  sesi_menit: number;
  versi: number;
  jenis: string[];
};

export type BrankasItemRingkas = {
  id: string;
  jenis: BrankasJenis;
  nama: string;
  waktu?: string;
  favorit?: boolean;
  sekali?: boolean;
  dibuat?: string;
  diubah?: string;
  situs?: string;
  alamat?: string;
  pengguna?: string;
  pemegang?: string;
  kedaluwarsa?: string;
  layanan?: string;
  pengenal?: string;
  email?: string;
  telepon?: string;
  akhir?: string;
  ada_sandi?: boolean;
  ada_nomor?: boolean;
  ada_nilai?: boolean;
  ada_catatan?: boolean;
  isian?: Record<string, string>;
};

export type BrankasItemPenuh = BrankasItemRingkas & {
  sandi?: string;
  nomor?: string;
  cvv?: string;
  nilai?: string;
  catatan?: string;
};

export type BrankasAuditItem = {
  at: string;
  aksi: string;
  ket: string;
};

export const LABEL_JENIS: Record<BrankasJenis, string> = {
  login: 'Login',
  kartu: 'Kartu',
  kunci: 'Kunci & API',
  kontak: 'Kontak',
};

const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const SYMBOLS = '!@#$%^&*-_';
const ALL_CHARS = LOWER + UPPER + DIGITS + SYMBOLS;

function randomIndex(max: number): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    const limit = Math.floor(0x100000000 / max) * max;
    let val = 0;
    do {
      crypto.getRandomValues(arr);
      val = arr[0];
    } while (val >= limit);
    return val % max;
  }
  return Math.floor(Math.random() * max);
}

/**
 * Buat sandi acak kuat dengan jaminan huruf kecil, kapital, angka, dan simbol.
 */
export function generateStrongPassword(length = 20): string {
  const n = Math.max(12, Math.min(Math.trunc(length), 64));
  const chars: string[] = [
    LOWER[randomIndex(LOWER.length)],
    UPPER[randomIndex(UPPER.length)],
    DIGITS[randomIndex(DIGITS.length)],
    SYMBOLS[randomIndex(SYMBOLS.length)],
  ];
  while (chars.length < n) {
    chars.push(ALL_CHARS[randomIndex(ALL_CHARS.length)]);
  }
  // Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

export type PasswordStrengthResult = {
  skor: 0 | 1 | 2 | 3 | 4;
  label: string;
  warna: string;
  persen: number;
};

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  if (!password) {
    return { skor: 0, label: 'Belum diisi', warna: '#64748b', persen: 0 };
  }
  let poin = 0;
  if (password.length >= 8) poin += 1;
  if (password.length >= 12) poin += 1;
  if (password.length >= 16) poin += 1;
  const ragam =
    Number(/[a-z]/.test(password)) +
    Number(/[A-Z]/.test(password)) +
    Number(/\d/.test(password)) +
    Number(/[^a-zA-Z0-9]/.test(password));
  if (ragam >= 3) poin += 1;
  if (ragam === 4 && password.length >= 14) poin += 1;

  if (poin <= 1) return { skor: 1, label: 'Lemah', warna: '#fb7185', persen: 25 };
  if (poin === 2) return { skor: 2, label: 'Cukup', warna: '#f59e0b', persen: 50 };
  if (poin === 3) return { skor: 3, label: 'Kuat', warna: '#38bdf8', persen: 75 };
  return { skor: 4, label: 'Sangat Kuat', warna: '#34d399', persen: 100 };
}

export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function buildItemSubtitle(item: BrankasItemRingkas): string {
  if (item.jenis === 'login') {
    return [item.situs, item.pengguna].filter(Boolean).join(' · ') || 'Tanpa situs';
  }
  if (item.jenis === 'kartu') {
    return (
      [item.pemegang, item.akhir ? `•••• ${item.akhir}` : '', item.kedaluwarsa ? `Berlaku ${item.kedaluwarsa}` : '']
        .filter(Boolean)
        .join(' · ') || 'Kartu tersimpan'
    );
  }
  if (item.jenis === 'kunci') {
    return (
      [item.layanan, item.pengenal, item.akhir ? `•••• ${item.akhir}` : ''].filter(Boolean).join(' · ') ||
      'Token / API Key'
    );
  }
  return [item.email, item.telepon, item.alamat].filter(Boolean).join(' · ') || 'Tanpa kontak';
}

export function primaryAgentRef(item: BrankasItemRingkas): string {
  const isian = item.isian || {};
  if (item.jenis === 'login') return isian.sandi || isian.pengguna || '';
  if (item.jenis === 'kartu') return isian.nomor || '';
  if (item.jenis === 'kunci') return isian.nilai || '';
  return isian.email || isian.telepon || '';
}

export function filterBrankasItems(
  items: BrankasItemRingkas[],
  tab: BrankasFilterTab,
  query: string
): BrankasItemRingkas[] {
  const q = query.trim().toLowerCase();
  return items
    .filter((it) => {
      if (tab !== 'semua' && it.jenis !== tab) return false;
      if (!q) return true;
      const gabung = [
        it.nama,
        it.situs,
        it.pengguna,
        it.pemegang,
        it.layanan,
        it.pengenal,
        it.email,
        it.telepon,
        it.alamat,
        it.waktu,
        it.akhir,
        LABEL_JENIS[it.jenis],
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return gabung.includes(q);
    })
    .toSorted((a, b) => Number(Boolean(b.favorit)) - Number(Boolean(a.favorit)) || a.nama.localeCompare(b.nama));
}

export function formatAuditAction(aksi: string): { judul: string; warna: string } {
  switch (aksi) {
    case 'buka':
      return { judul: 'Brankas dibuka', warna: '#34d399' };
    case 'buat-brankas':
      return { judul: 'Brankas pertama kali dibuat', warna: '#34d399' };
    case 'kunci':
      return { judul: 'Brankas dikunci menyeluruh', warna: '#a78bfa' };
    case 'isi':
      return { judul: 'Agen mengisi data ke peramban', warna: '#22d3ee' };
    case 'tolak-isi':
      return { judul: 'Akses agen ditolak otomatis', warna: '#fb7185' };
    case 'gagal-buka':
    case 'gagal-ganti-frasa':
      return { judul: 'Percobaan frasa sandi salah', warna: '#fb7185' };
    case 'izin-bayar':
      return { judul: 'Izin bayar kartu diberikan (5 mnt)', warna: '#f59e0b' };
    case 'izin-kunci':
      return { judul: 'Izin pakai API Key diberikan (5 mnt)', warna: '#f59e0b' };
    case 'simpan':
      return { judul: 'Entri disimpan / diperbarui', warna: '#38bdf8' };
    case 'hapus':
    case 'hapus-sekali':
      return { judul: 'Entri dihapus dari Brankas', warna: '#94a3b8' };
    case 'favorit':
      return { judul: 'Status favorit diubah', warna: '#fbbf24' };
    case 'ganti-frasa':
      return { judul: 'Frasa sandi master diganti', warna: '#a78bfa' };
    case 'unduh-cadangan':
      return { judul: 'Cadangan terenkripsi diunduh', warna: '#22d3ee' };
    case 'form-buat':
    case 'form-masuk':
    case 'form-antre':
    case 'gabung-form':
      return { judul: 'Aktivitas Form Aman', warna: '#38bdf8' };
    default:
      return { judul: aksi || 'Aktivitas Brankas', warna: '#94a3b8' };
  }
}

export function formatAuditTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

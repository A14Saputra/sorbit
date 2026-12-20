/**
 * Koleksi contoh instruksi Beranda Sorbit yang berganti setiap refresh/hari.
 * Dikelompokkan per kategori agar 3 kartu yang tampil selalu beragam topiknya.
 */

export interface PromptGroup {
  category: string;
  prompts: string[];
}

export const SORBIT_PROMPT_GROUPS: PromptGroup[] = [
  {
    category: 'coding',
    prompts: [
      'Kenali proyek di folder ini dan jelaskan dengan bahasa sederhana cara kerjanya',
      'Audit kode di folder proyek ini, temukan bug tersembunyi atau celah keamanan paling penting',
      'Rapikan struktur kode dan hapus berkas duplikat yang sudah tidak terpakai di proyek ini',
      'Buatkan skrip otomatis untuk mempercepat pekerjaan rutin saya di VPS ini',
    ],
  },
  {
    category: 'memori',
    prompts: [
      'Rangkum catatan terbaru di memori saya lalu susun 3 prioritas utama hari ini',
      'Cek catatan & proyek yang sedang berjalan, apa hal yang paling dekat untuk diselesaikan?',
      'Bantu saya menyusun rencana kerja minggu ini berdasarkan catatan yang sudah tersimpan',
      'Buat catatan terstruktur tentang ide baru yang mau saya kerjakan hari ini',
    ],
  },
  {
    category: 'freelance',
    prompts: [
      'Carikan peluang proyek freelance terbaru yang paling cocok dengan keahlian saya hari ini',
      'Buatkan draf proposal penawaran klien yang singkat, meyakinkan, dan langsung ke inti',
      'Bantu saya hitung estimasi waktu dan harga yang pas untuk sebuah proyek klien',
      'Susun daftar portofolio mini yang paling kuat untuk menarik klien freelance',
    ],
  },
  {
    category: 'riset',
    prompts: [
      'Riset tren teknologi atau alat AI terbaru minggu ini yang benar-benar berguna untuk kerja saya',
      'Bandingkan dua teknologi atau layanan secara jujur: kelebihan, kekurangan, dan mana yang lebih hemat',
      'Jelaskan konsep teknis yang rumit dengan analogi sederhana agar mudah langsung dipraktikkan',
      'Ringkaskan artikel, video, atau dokumen panjang jadi poin-poin inti yang bisa langsung dipakai',
    ],
  },
  {
    category: 'konten',
    prompts: [
      'Buatkan 5 ide konten pendek (Shorts/Reels) beserta hook pembuka 3 detik pertama yang menarik',
      'Tulis naskah presentasi atau pesan profesional yang sopan, singkat, dan enak dibaca',
      'Ubah catatan mentah saya menjadi tulisan rapi siap kirim atau siap dipublikasikan',
      'Bantu brainstorm 3 ide produk digital atau alat kecil yang bisa menghasilkan pemasukan tambahan',
    ],
  },
  {
    category: 'sistem',
    prompts: [
      'Cek kondisi VPS saat ini: pemakaian RAM, disk, dan pastikan semua layanan Sorbit berjalan normal',
      'Periksa jadwal tugas otomatis (cron) yang aktif dan pastikan semuanya berjalan sesuai rencana',
      'Buatkan halaman web kecil atau dashboard pribadi yang rapi dan langsung bisa saya buka',
      'Bantu cek berkas terbaru di folder kerja lalu siapkan ringkasan singkatnya untuk saya',
    ],
  },
];

const LAST_SET_STORAGE_KEY = 'sorbit.beranda.lastPromptSet';

function acakArray<T>(items: T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function bacaSetTerakhir(storage?: Pick<Storage, 'getItem'>): string[] {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : undefined);
    const raw = store?.getItem(LAST_SET_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function simpanSetTerakhir(prompts: string[], storage?: Pick<Storage, 'setItem'>): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : undefined);
    store?.setItem(LAST_SET_STORAGE_KEY, JSON.stringify(prompts));
  } catch {
    // Abaikan jika sessionStorage tidak tersedia
  }
}

/**
 * Memilih `count` contoh instruksi secara beragam (1 per kategori bila memungkinkan)
 * dan menghindari pengulangan persis dari refresh sebelumnya.
 */
export function pickFreshDailyPrompts(options?: {
  count?: number;
  customPool?: string[];
  exclude?: string[];
  rng?: () => number;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
}): string[] {
  const count = options?.count ?? 3;
  const rng = options?.rng ?? Math.random;
  const prevSet = new Set([...(options?.exclude ?? []), ...bacaSetTerakhir(options?.storage)]);

  // Jika asisten kustom punya daftar instruksi sendiri (>0), acak dari sana bila jumlahnya melebihi `count`.
  const customPool = (options?.customPool ?? []).map((p) => p.trim()).filter(Boolean);
  if (customPool.length > 0) {
    if (customPool.length <= count) {
      return customPool;
    }
    const segar = customPool.filter((p) => !prevSet.has(p));
    const kandidat = segar.length >= count ? segar : customPool;
    const hasil = acakArray(kandidat, rng).slice(0, count);
    simpanSetTerakhir(hasil, options?.storage);
    return hasil;
  }

  // Pilih kategori secara acak agar 3 kartu selalu lintas topik.
  const grupAcak = acakArray(SORBIT_PROMPT_GROUPS, rng);
  const hasil: string[] = [];

  for (const grup of grupAcak) {
    if (hasil.length >= count) break;
    const kandidatSegar = grup.prompts.filter((p) => !prevSet.has(p));
    const sumber = kandidatSegar.length > 0 ? kandidatSegar : grup.prompts;
    const terpilih = sumber[Math.floor(rng() * sumber.length)];
    if (terpilih && !hasil.includes(terpilih)) {
      hasil.push(terpilih);
    }
  }

  simpanSetTerakhir(hasil, options?.storage);
  return hasil;
}

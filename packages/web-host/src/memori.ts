/**
 * Layanan Catatan & Memori Sorbit (WebUI).
 *
 * Membaca, mencari, dan menyimpan berkas Markdown di vault catatan Bos
 * (`~/catatan-bos` atau `CATATAN_VAULT`), sekaligus menyediakan pengambilan
 * konteks memori ringkas untuk disisipkan otomatis ke setiap chat AI.
 *
 * Semua endpoint HTTP wajib terautentikasi ke backend `/api/auth/user`.
 */

import fs from 'node:fs/promises';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { sudahMasuk } from './cadangan.js';

export const CATATAN_API = '/catatan-api/';
export const DEFAULT_MEMORI_INTI_PATH = '00-Memori-Inti.md';
const USULAN_MEMORI_PATH = '90-Sistem/Usulan-Memori.json';

export type UsulanMemoriItem = {
  id: string;
  ringkasan: string;
  sumber: string;
  tanggal: number;
  status: 'menunggu' | 'disetujui' | 'diabaikan';
};

type PenyimpananUsulanMemori = {
  terakhirDisaring: number;
  usulan: UsulanMemoriItem[];
};

const CATATAN_MAX_BYTES = 2 * 1024 * 1024;
const MEMORI_INTI_KANDIDAT = ['00-Memori-Inti.md', '90-Sistem/Memori Inti.md'];
const MEMORI_MARKER_RE = /\[\[SORBIT_MEMORI\]\][\s\S]*?\[\[\/SORBIT_MEMORI\]\]/g;
const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;
const MAX_INTI_CHARS = 900;
const MAX_CUPLIKAN_CHARS = 450;
const MAX_TOTAL_KONTEKS_CHARS = 2200;

const KATA_UMUM = new Set([
  // Bahasa Indonesia
  'yang', 'dan', 'di', 'ke', 'dari', 'ini', 'itu', 'ada', 'bisa', 'untuk', 'dengan',
  'pada', 'atau', 'juga', 'sudah', 'belum', 'akan', 'saya', 'aku', 'kamu', 'anda',
  'kita', 'kami', 'mereka', 'dia', 'bos', 'tolong', 'coba', 'gimana', 'bagaimana',
  'apa', 'siapa', 'kapan', 'dimana', 'kenapa', 'mengapa', 'kalau', 'jika', 'bila',
  'jadi', 'tapi', 'tetapi', 'karena', 'sebab', 'agar', 'supaya', 'oleh', 'dalam',
  'lagi', 'masih', 'hanya', 'cuma', 'saja', 'aja', 'dong', 'nih', 'sih', 'kan',
  'ya', 'iya', 'tidak', 'nggak', 'enggak', 'gak', 'ga', 'mau', 'ingin', 'perlu',
  'harus', 'boleh', 'buat', 'bikin', 'kasih', 'beri', 'lihat', 'cari', 'cek',
  'halo', 'hai', 'selamat', 'pagi', 'siang', 'sore', 'malam', 'terima', 'kasih',
  'makasih', 'oke', 'ok', 'siap', 'gas', 'lanjut', 'sama', 'lebih', 'kurang',
  'sangat', 'banget', 'sekali', 'semua', 'setiap', 'tiap', 'satu', 'dua', 'tiga',
  'gitu', 'begitu', 'kayak', 'seperti', 'tentang', 'soal', 'pas', 'saat', 'waktu',
  // Bahasa Inggris
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'has', 'had', 'are',
  'was', 'were', 'not', 'but', 'you', 'your', 'can', 'could', 'would', 'should',
  'please', 'help', 'make', 'get', 'let', 'just', 'how', 'what', 'when', 'where',
  'why', 'who', 'about', 'into', 'than', 'then', 'there', 'here', 'hello', 'thanks',
]);

export type CatatanRingkas = {
  path: string;
  diubah: number;
  ringkas?: string;
};

export type HasilCariCatatan = {
  path: string;
  judul: string;
  diubah: number;
  cuplikan: string;
  skor: number;
};

export type SumberMemori = {
  path: string;
  judul: string;
  inti: boolean;
};

export type HasilKonteksMemori = {
  sumber: SumberMemori[];
  teks: string;
};

type EntriIndeks = {
  path: string;
  judul: string;
  diubah: number;
  isiBersih: string;
  isiKecil: string;
  judulKecil: string;
  headingKecil: string;
  tokenJudul: Set<string>;
  tokenHeading: Set<string>;
  freqIsi: Map<string, number>;
};

const cacheIndeks = new Map<string, Map<string, EntriIndeks>>();

export function defaultCatatanVault(): string {
  return process.env.CATATAN_VAULT || path.join(os.homedir(), 'catatan-bos');
}

function kirimJson(res: ServerResponse, kode: number, data: unknown): void {
  res.writeHead(kode, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

function bacaBadan(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let total = 0;
    const potongan: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > CATATAN_MAX_BYTES) {
        reject(new Error('TERLALU_BESAR'));
        req.destroy();
        return;
      }
      potongan.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(potongan).toString('utf8')));
    req.on('error', reject);
  });
}

/** Ubah jalur relatif dari klien menjadi jalur absolut, atau null bila keluar vault. */
export function catatanPath(vaultDir: string, rel: string): string | null {
  const akar = path.resolve(vaultDir);
  const abs = path.resolve(akar, rel);
  return abs === akar || abs.startsWith(akar + path.sep) ? abs : null;
}

/** Pastikan jalur dan induk nyatanya tidak keluar dari vault lewat symlink. */
async function pastikanDalamVault(vaultDir: string, targetAbs: string): Promise<boolean> {
  try {
    const akarNyata = await fs.realpath(vaultDir);
    let cek = targetAbs;
    while (true) {
      try {
        const nyata = await fs.realpath(cek);
        return nyata === akarNyata || nyata.startsWith(akarNyata + path.sep);
      } catch {
        const induk = path.dirname(cek);
        if (induk === cek) return false;
        cek = induk;
      }
    }
  } catch {
    return false;
  }
}

function judulDariPath(rel: string): string {
  return rel.replace(/\.md$/i, '').split('/').pop() || rel;
}

export function bersihkanIsiCatatan(mentah: string): string {
  return mentah
    .replace(FRONTMATTER_RE, '')
    .replace(MEMORI_MARKER_RE, '')
    .replace(/\r\n/g, '\n')
    .trim();
}

export function ekstrakToken(teks: string): string[] {
  const mentah = teks.toLowerCase().split(/[^\p{L}\p{N}_-]+/u);
  const hasil: string[] = [];
  for (const k of mentah) {
    if (k.length < 2) continue;
    if (KATA_UMUM.has(k)) continue;
    hasil.push(k);
  }
  return hasil;
}

function bangunEntri(rel: string, diubah: number, isiMentah: string): EntriIndeks {
  const judul = judulDariPath(rel);
  const isiBersih = bersihkanIsiCatatan(isiMentah);
  const heading = isiBersih
    .split('\n')
    .filter((b) => /^#{1,4}\s+/.test(b))
    .map((b) => b.replace(/^#{1,4}\s+/, ''))
    .join(' ');

  const freqIsi = new Map<string, number>();
  for (const t of ekstrakToken(isiBersih)) {
    freqIsi.set(t, (freqIsi.get(t) ?? 0) + 1);
  }

  return {
    path: rel,
    judul,
    diubah,
    isiBersih,
    isiKecil: isiBersih.toLowerCase(),
    judulKecil: judul.toLowerCase(),
    headingKecil: heading.toLowerCase(),
    tokenJudul: new Set(ekstrakToken(judul)),
    tokenHeading: new Set(ekstrakToken(heading)),
    freqIsi,
  };
}

export async function daftarBerkasCatatan(vaultDir: string): Promise<CatatanRingkas[]> {
  const hasil: CatatanRingkas[] = [];
  const jelajah = async (rel: string): Promise<void> => {
    const isi = await fs.readdir(path.join(vaultDir, rel), { withFileTypes: true });
    for (const e of isi) {
      if (e.name.startsWith('.')) continue;
      const anak = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        await jelajah(anak);
      } else if (e.isFile() && e.name.endsWith('.md')) {
        const st = await fs.stat(path.join(vaultDir, anak));
        hasil.push({ path: anak, diubah: st.mtimeMs });
      }
    }
  };
  await jelajah('');
  return hasil.sort((a, b) => b.diubah - a.diubah);
}

async function muatIndeks(vaultDir: string): Promise<EntriIndeks[]> {
  const akar = path.resolve(vaultDir);
  let peta = cacheIndeks.get(akar);
  if (!peta) {
    peta = new Map();
    cacheIndeks.set(akar, peta);
  }

  let daftar: CatatanRingkas[];
  try {
    daftar = await daftarBerkasCatatan(akar);
  } catch {
    return [];
  }

  const masihAda = new Set<string>();
  const hasil: EntriIndeks[] = [];

  for (const berkas of daftar) {
    masihAda.add(berkas.path);
    const lama = peta.get(berkas.path);
    if (lama && lama.diubah === berkas.diubah) {
      hasil.push(lama);
      continue;
    }
    try {
      const isi = await fs.readFile(path.join(akar, berkas.path), 'utf8');
      const baru = bangunEntri(berkas.path, berkas.diubah, isi);
      peta.set(berkas.path, baru);
      hasil.push(baru);
    } catch {
      // Lewati berkas yang gagal dibaca
    }
  }

  for (const k of peta.keys()) {
    if (!masihAda.has(k)) peta.delete(k);
  }

  return hasil;
}

function potongRapi(teks: string, batas: number): string {
  const ringkas = teks.replace(/\n{3,}/g, '\n\n').trim();
  if (ringkas.length <= batas) return ringkas;
  const potong = ringkas.slice(0, batas);
  const akhirBaris = potong.lastIndexOf('\n');
  const akhirSpasi = potong.lastIndexOf(' ');
  const titik = akhirBaris > batas * 0.65 ? akhirBaris : akhirSpasi > batas * 0.7 ? akhirSpasi : batas;
  return `${potong.slice(0, titik).trim()}…`;
}

function ekstrakCuplikan(isiBersih: string, tokenQuery: string[], batas: number): string {
  if (!isiBersih) return '';
  if (tokenQuery.length === 0) return potongRapi(isiBersih, batas);

  const baris = isiBersih
    .split('\n')
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
  if (baris.length === 0) return '';

  let idxTerbaik = 0;
  let skorTerbaik = -1;
  for (let i = 0; i < baris.length; i++) {
    const rendah = baris[i].toLowerCase();
    let skor = 0;
    for (const t of tokenQuery) {
      if (rendah.includes(t)) skor += 1;
    }
    if (skor > skorTerbaik) {
      skorTerbaik = skor;
      idxTerbaik = i;
    }
  }

  if (skorTerbaik <= 0) return potongRapi(isiBersih, batas);

  const mulai = Math.max(0, idxTerbaik - 1);
  const dipilih: string[] = [];
  let panjang = 0;
  for (let i = mulai; i < baris.length; i++) {
    const b = baris[i];
    if (dipilih.length > 0 && panjang + b.length + 1 > batas) break;
    dipilih.push(b);
    panjang += b.length + 1;
  }
  return potongRapi(dipilih.join('\n'), batas);
}

/**
 * Cari catatan paling relevan berdasarkan judul, heading, dan isi berkas.
 */
export async function cariCatatan(
  vaultDir: string,
  query: string,
  opsi: { batas?: number; kecualikan?: Set<string>; skorMin?: number } = {}
): Promise<HasilCariCatatan[]> {
  const bersih = query.trim();
  if (!bersih) return [];

  const batas = Math.max(1, Math.min(opsi.batas ?? 15, 50));
  const skorMin = opsi.skorMin ?? 0.5;
  const queryKecil = bersih.toLowerCase();
  const tokenUnik = Array.from(new Set(ekstrakToken(bersih))).slice(0, 14);
  const entri = await muatIndeks(vaultDir);
  if (entri.length === 0) return [];

  const sekarang = Date.now();
  const cocok: HasilCariCatatan[] = [];

  for (const e of entri) {
    if (opsi.kecualikan?.has(e.path)) continue;

    let skor = 0;
    let tokenCocok = 0;

    if (queryKecil.length >= 3) {
      if (e.judulKecil.includes(queryKecil)) skor += 12;
      else if (e.isiKecil.includes(queryKecil)) skor += 6;
    }

    for (const t of tokenUnik) {
      let adaDiEntri = false;
      if (e.tokenJudul.has(t)) {
        skor += 5;
        adaDiEntri = true;
      } else if (e.judulKecil.includes(t)) {
        skor += 2.5;
        adaDiEntri = true;
      }

      if (e.tokenHeading.has(t) || e.headingKecil.includes(t)) {
        skor += 3;
        adaDiEntri = true;
      }

      const f = e.freqIsi.get(t) ?? 0;
      if (f > 0) {
        skor += Math.min(f, 5) * 1.2;
        adaDiEntri = true;
      }

      if (adaDiEntri) tokenCocok += 1;
    }

    if (tokenCocok >= 2) {
      skor += tokenCocok * 1.5;
    }

    if (skor <= 0) continue;

    // Prioritaskan catatan terkurasi dibanding arsip percakapan mentah
    const faktorFolder = e.path.startsWith('50-Percakapan/') ? 0.85 : 1.35;
    // Tambahan kecil untuk catatan yang baru diperbarui
    const umurHari = Math.max(0, (sekarang - e.diubah) / (1000 * 60 * 60 * 24));
    const bonusBaru = umurHari <= 30 ? (1 - umurHari / 30) * 0.5 : 0;

    const skorAkhir = Number((skor * faktorFolder + bonusBaru).toFixed(2));
    if (skorAkhir < skorMin) continue;

    cocok.push({
      path: e.path,
      judul: e.judul,
      diubah: e.diubah,
      cuplikan: ekstrakCuplikan(e.isiBersih, tokenUnik, MAX_CUPLIKAN_CHARS),
      skor: skorAkhir,
    });
  }

  cocok.sort((a, b) => b.skor - a.skor || b.diubah - a.diubah);
  return cocok.slice(0, batas);
}

function buatRingkasanSatuBaris(isiBersih: string): string {
  const baris = isiBersih
    .split('\n')
    .map((b) => b.replace(/^[#>*\-\d.\s]+/, '').trim())
    .find((b) => b.length > 0 && !b.startsWith('!['));
  if (!baris) return '';
  return baris.length > 110 ? `${baris.slice(0, 107).trim()}…` : baris;
}

function sanitasiNamaBerkas(nama: string): string {
  return nama
    .replace(/\.md$/i, '')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/**
 * Ambil konteks memori ringkas untuk disisipkan ke prompt AI:
 * Memori Inti (bila ada dan berisi) + maksimal 3 catatan paling relevan.
 * Berkas di `99-Arsip/` otomatis dikecualikan agar catatan usang tidak ikut masuk.
 */
export async function ambilKonteksMemori(vaultDir: string, query: string): Promise<HasilKonteksMemori> {
  const sumber: SumberMemori[] = [];
  const bagian: string[] = [];
  const kecualikan = new Set<string>();
  let sisaKarakter = MAX_TOTAL_KONTEKS_CHARS;

  // 1. Cek Memori Inti (selalu disertakan singkat bila ada isinya)
  for (const kandidat of MEMORI_INTI_KANDIDAT) {
    const abs = catatanPath(vaultDir, kandidat);
    if (!abs) continue;
    try {
      const mentah = await fs.readFile(abs, 'utf8');
      const bersih = bersihkanIsiCatatan(mentah);
      // Abaikan jika hanya berisi judul kosong tanpa isi poin
      const isiTanpaJudul = bersih.replace(/^#.*$/gm, '').trim();
      if (isiTanpaJudul.length > 0) {
        const ringkas = potongRapi(bersih, MAX_INTI_CHARS);
        sumber.push({ path: kandidat, judul: judulDariPath(kandidat), inti: true });
        bagian.push(`### Memori Inti (${kandidat})\n${ringkas}`);
        sisaKarakter -= ringkas.length + 40;
        kecualikan.add(kandidat);
        break;
      }
    } catch {
      // Tidak ada file ini, lanjut kandidat berikutnya
    }
  }

  // 2. Cari maksimal 3 catatan paling relevan dengan pesan pengguna (lewati 99-Arsip/)
  const tokenQuery = ekstrakToken(query);
  if (tokenQuery.length > 0 && sisaKarakter > 200) {
    const semuaCocok = await cariCatatan(vaultDir, query, {
      batas: 8,
      kecualikan,
      skorMin: 4.0,
    });
    const cocok = semuaCocok.filter((item) => !item.path.startsWith('99-Arsip/')).slice(0, 3);
    const catatanBagian: string[] = [];
    for (const item of cocok) {
      if (!item.cuplikan || sisaKarakter < 140) break;
      const cuplikan = potongRapi(item.cuplikan, Math.min(MAX_CUPLIKAN_CHARS, sisaKarakter - 60));
      sumber.push({ path: item.path, judul: item.judul, inti: false });
      catatanBagian.push(`[${catatanBagian.length + 1}] ${item.judul} (${item.path})\n${cuplikan}`);
      sisaKarakter -= cuplikan.length + item.path.length + 30;
    }
    if (catatanBagian.length > 0) {
      bagian.push(`### Catatan Terkait\n${catatanBagian.join('\n\n')}`);
    }
  }

  return {
    sumber,
    teks: bagian.join('\n\n').trim(),
  };
}

/**
 * Cari jalur unik agar pembuatan catatan baru tidak pernah menimpa berkas lama.
 */
async function jalurUnikJikaAda(vaultDir: string, relAwal: string): Promise<{ rel: string; abs: string } | null> {
  const absAwal = catatanPath(vaultDir, relAwal);
  if (!absAwal) return null;
  try {
    await fs.access(absAwal);
  } catch {
    return { rel: relAwal, abs: absAwal };
  }

  const dasar = relAwal.replace(/\.md$/i, '');
  for (let i = 2; i <= 99; i++) {
    const kandidatRel = `${dasar} (${i}).md`;
    const kandidatAbs = catatanPath(vaultDir, kandidatRel);
    if (!kandidatAbs) return null;
    try {
      await fs.access(kandidatAbs);
    } catch {
      return { rel: kandidatRel, abs: kandidatAbs };
    }
  }
  return null;
}

/**
 * Handler HTTP `/catatan-api/*`:
 *   GET  /catatan-api/daftar
 *   GET  /catatan-api/isi?path=<rel>
 *   POST /catatan-api/simpan          { path, isi, buatBaru? }
 *   GET  /catatan-api/cari?q=<kata>
 *   GET  /catatan-api/konteks?q=<pesan>
 */
export async function layaniCatatanApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  backendPort: number,
  vaultDir: string = defaultCatatanVault()
): Promise<void> {
  if (!(await sudahMasuk(req, backendPort))) {
    kirimJson(res, 401, { error: 'PERLU_MASUK' });
    return;
  }

  const aksi = url.pathname.slice(CATATAN_API.length);

  if (aksi === 'daftar' && req.method === 'GET') {
    try {
      const entri = await muatIndeks(vaultDir);
      const hasil: CatatanRingkas[] = entri
        .map((e) => ({
          path: e.path,
          diubah: e.diubah,
          ringkas: buatRingkasanSatuBaris(e.isiBersih),
        }))
        .toSorted((a, b) => b.diubah - a.diubah);
      kirimJson(res, 200, hasil);
    } catch {
      kirimJson(res, 500, { error: 'VAULT_TIDAK_TERBACA' });
    }
    return;
  }

  if (aksi === 'isi' && req.method === 'GET') {
    const abs = catatanPath(vaultDir, url.searchParams.get('path') || '');
    if (!abs || !abs.endsWith('.md') || !(await pastikanDalamVault(vaultDir, abs))) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }
    try {
      kirimJson(res, 200, { isi: await fs.readFile(abs, 'utf8') });
    } catch {
      kirimJson(res, 404, { error: 'TIDAK_DITEMUKAN' });
    }
    return;
  }

  if (aksi === 'simpan' && req.method === 'POST') {
    let badan: { path?: string; isi?: string; buatBaru?: boolean };
    try {
      badan = JSON.parse(await bacaBadan(req)) as { path?: string; isi?: string; buatBaru?: boolean };
    } catch (e) {
      const kode = (e as Error).message === 'TERLALU_BESAR' ? 413 : 400;
      kirimJson(res, kode, { error: kode === 413 ? 'TERLALU_BESAR' : 'BADAN_BURUK' });
      return;
    }

    const relInput = typeof badan.path === 'string' ? badan.path.trim() : '';
    const absInput = catatanPath(vaultDir, relInput);
    if (!absInput || typeof badan.isi !== 'string' || !absInput.endsWith('.md')) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }

    let relFinal = relInput;
    let absFinal = absInput;
    if (badan.buatBaru) {
      const unik = await jalurUnikJikaAda(vaultDir, relInput);
      if (!unik) {
        kirimJson(res, 409, { error: 'SUDAH_ADA' });
        return;
      }
      relFinal = unik.rel;
      absFinal = unik.abs;
    }

    await fs.mkdir(vaultDir, { recursive: true });
    if (!(await pastikanDalamVault(vaultDir, absFinal))) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }

    await fs.mkdir(path.dirname(absFinal), { recursive: true });
    await fs.writeFile(absFinal, badan.isi, 'utf8');
    kirimJson(res, 200, { ok: true, path: relFinal });
    return;
  }

  if (aksi === 'ubah-nama' && req.method === 'POST') {
    let badan: { path?: string; namaBaru?: string };
    try {
      badan = JSON.parse(await bacaBadan(req)) as { path?: string; namaBaru?: string };
    } catch {
      kirimJson(res, 400, { error: 'BADAN_BURUK' });
      return;
    }

    const relLama = typeof badan.path === 'string' ? badan.path.trim() : '';
    const namaBersih = typeof badan.namaBaru === 'string' ? sanitasiNamaBerkas(badan.namaBaru) : '';
    if (!relLama || !namaBersih) {
      kirimJson(res, 400, { error: 'NAMA_TIDAK_SAH' });
      return;
    }
    if (MEMORI_INTI_KANDIDAT.includes(relLama)) {
      kirimJson(res, 400, { error: 'MEMORI_INTI_TETAP' });
      return;
    }

    const absLama = catatanPath(vaultDir, relLama);
    const dirRel = relLama.includes('/') ? relLama.slice(0, relLama.lastIndexOf('/')) : '';
    const relBaru = dirRel ? `${dirRel}/${namaBersih}.md` : `${namaBersih}.md`;
    const absBaru = catatanPath(vaultDir, relBaru);

    if (!absLama || !absBaru || !absLama.endsWith('.md') || !(await pastikanDalamVault(vaultDir, absLama))) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }
    if (relLama === relBaru) {
      kirimJson(res, 200, { ok: true, path: relBaru });
      return;
    }
    try {
      await fs.access(absLama);
    } catch {
      kirimJson(res, 404, { error: 'TIDAK_DITEMUKAN' });
      return;
    }
    try {
      await fs.access(absBaru);
      kirimJson(res, 409, { error: 'SUDAH_ADA' });
      return;
    } catch {
      // Aman: berkas tujuan belum ada
    }
    if (!(await pastikanDalamVault(vaultDir, absBaru))) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }
    await fs.rename(absLama, absBaru);
    kirimJson(res, 200, { ok: true, path: relBaru });
    return;
  }

  if (aksi === 'arsip' && req.method === 'POST') {
    let badan: { path?: string };
    try {
      badan = JSON.parse(await bacaBadan(req)) as { path?: string };
    } catch {
      kirimJson(res, 400, { error: 'BADAN_BURUK' });
      return;
    }

    const relLama = typeof badan.path === 'string' ? badan.path.trim() : '';
    if (!relLama || MEMORI_INTI_KANDIDAT.includes(relLama) || relLama.startsWith('99-Arsip/')) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }

    const absLama = catatanPath(vaultDir, relLama);
    if (!absLama || !absLama.endsWith('.md') || !(await pastikanDalamVault(vaultDir, absLama))) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }
    try {
      await fs.access(absLama);
    } catch {
      kirimJson(res, 404, { error: 'TIDAK_DITEMUKAN' });
      return;
    }

    const namaFile = path.basename(relLama);
    const unik = await jalurUnikJikaAda(vaultDir, `99-Arsip/${namaFile}`);
    if (!unik || !(await pastikanDalamVault(vaultDir, unik.abs))) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }

    await fs.mkdir(path.dirname(unik.abs), { recursive: true });
    await fs.rename(absLama, unik.abs);
    kirimJson(res, 200, { ok: true, path: unik.rel });
    return;
  }

  if (aksi === 'pulihkan' && req.method === 'POST') {
    let badan: { path?: string };
    try {
      badan = JSON.parse(await bacaBadan(req)) as { path?: string };
    } catch {
      kirimJson(res, 400, { error: 'BADAN_BURUK' });
      return;
    }

    const relLama = typeof badan.path === 'string' ? badan.path.trim() : '';
    if (!relLama || !relLama.startsWith('99-Arsip/')) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }

    const absLama = catatanPath(vaultDir, relLama);
    if (!absLama || !absLama.endsWith('.md') || !(await pastikanDalamVault(vaultDir, absLama))) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }
    try {
      await fs.access(absLama);
    } catch {
      kirimJson(res, 404, { error: 'TIDAK_DITEMUKAN' });
      return;
    }

    const namaFile = path.basename(relLama);
    const unik = await jalurUnikJikaAda(vaultDir, `00-Masuk/${namaFile}`);
    if (!unik || !(await pastikanDalamVault(vaultDir, unik.abs))) {
      kirimJson(res, 400, { error: 'JALUR_TIDAK_SAH' });
      return;
    }

    await fs.mkdir(path.dirname(unik.abs), { recursive: true });
    await fs.rename(absLama, unik.abs);
    kirimJson(res, 200, { ok: true, path: unik.rel });
    return;
  }

  if (aksi === 'cari' && req.method === 'GET') {
    const q = url.searchParams.get('q') || '';
    const batasRaw = Number(url.searchParams.get('batas') || '20');
    const batas = Number.isFinite(batasRaw) ? batasRaw : 20;
    try {
      const hasil = await cariCatatan(vaultDir, q, { batas });
      kirimJson(res, 200, { hasil });
    } catch {
      kirimJson(res, 500, { error: 'PENCARIAN_GAGAL' });
    }
    return;
  }

  if (aksi === 'konteks' && req.method === 'GET') {
    const q = url.searchParams.get('q') || '';
    try {
      const hasil = await ambilKonteksMemori(vaultDir, q);
      kirimJson(res, 200, hasil);
    } catch {
      kirimJson(res, 200, { sumber: [], teks: '' });
    }
    return;
  }

  if (aksi === 'usulan' && req.method === 'GET') {
    const data = await bacaPenyimpananUsulan(vaultDir);
    kirimJson(res, 200, {
      ok: true,
      terakhirDisaring: data.terakhirDisaring,
      usulan: data.usulan.filter((u) => u.status === 'menunggu'),
    });
    return;
  }

  if (aksi === 'usulan/saring' && req.method === 'POST') {
    try {
      const hasil = await saringUsulanMemori(vaultDir);
      kirimJson(res, 200, {
        ok: true,
        ditambahkan: hasil.ditambahkan,
        terakhirDisaring: hasil.data.terakhirDisaring,
        usulan: hasil.data.usulan.filter((u) => u.status === 'menunggu'),
      });
    } catch {
      kirimJson(res, 500, { error: 'GAGAL_SARING_USULAN' });
    }
    return;
  }

  if (aksi === 'usulan/setujui' && req.method === 'POST') {
    let badan: { id?: string };
    try {
      badan = JSON.parse(await bacaBadan(req)) as { id?: string };
    } catch {
      kirimJson(res, 400, { error: 'BADAN_BURUK' });
      return;
    }
    const id = typeof badan.id === 'string' ? badan.id.trim() : '';
    if (!id) {
      kirimJson(res, 400, { error: 'ID_KOSONG' });
      return;
    }
    const hasil = await setujuiUsulanMemori(vaultDir, id);
    if (!hasil) {
      kirimJson(res, 404, { error: 'USULAN_TIDAK_DITEMUKAN' });
      return;
    }
    kirimJson(res, 200, { ok: true, usulan: hasil });
    return;
  }

  if (aksi === 'usulan/abaikan' && req.method === 'POST') {
    let badan: { id?: string };
    try {
      badan = JSON.parse(await bacaBadan(req)) as { id?: string };
    } catch {
      kirimJson(res, 400, { error: 'BADAN_BURUK' });
      return;
    }
    const id = typeof badan.id === 'string' ? badan.id.trim() : '';
    if (!id) {
      kirimJson(res, 400, { error: 'ID_KOSONG' });
      return;
    }
    const ok = await abaikanUsulanMemori(vaultDir, id);
    kirimJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'USULAN_TIDAK_DITEMUKAN' });
    return;
  }

  kirimJson(res, 404, { error: 'AKSI_TIDAK_DIKENAL' });
}

const SINYAL_USULAN_RE =
  /\b(saya mau|jangan pernah|selalu|preferensi|aturan|keputusan|target|fokus|prioritas|proyek baru|gunakan|wajib|panggil saya|jadwal|rutin)\b/i;

function normalisasiBanding(teks: string): string {
  return teks
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function bacaPenyimpananUsulan(vaultDir: string): Promise<PenyimpananUsulanMemori> {
  const abs = catatanPath(vaultDir, USULAN_MEMORI_PATH);
  if (!abs) return { terakhirDisaring: 0, usulan: [] };
  try {
    const raw = await fs.readFile(abs, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PenyimpananUsulanMemori>;
    return {
      terakhirDisaring: typeof parsed.terakhirDisaring === 'number' ? parsed.terakhirDisaring : 0,
      usulan: Array.isArray(parsed.usulan) ? parsed.usulan : [],
    };
  } catch {
    return { terakhirDisaring: 0, usulan: [] };
  }
}

async function simpanPenyimpananUsulan(vaultDir: string, data: PenyimpananUsulanMemori): Promise<void> {
  const abs = catatanPath(vaultDir, USULAN_MEMORI_PATH);
  if (!abs) return;
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, JSON.stringify(data, null, 2), 'utf8');
}

export async function saringUsulanMemori(
  vaultDir: string
): Promise<{ ditambahkan: number; data: PenyimpananUsulanMemori }> {
  const penyimpanan = await bacaPenyimpananUsulan(vaultDir);
  const batasWaktu = Date.now() - 7 * 24 * 60 * 60 * 1000;

  let teksInti = '';
  for (const kandidat of MEMORI_INTI_KANDIDAT) {
    const abs = catatanPath(vaultDir, kandidat);
    if (!abs) continue;
    try {
      teksInti = await fs.readFile(abs, 'utf8');
      break;
    } catch {
      // Lanjut kandidat berikutnya
    }
  }
  const intiNorm = normalisasiBanding(teksInti);
  const sudahAda = new Set(penyimpanan.usulan.map((u) => normalisasiBanding(u.ringkasan)));

  const berkasList = (await daftarBerkasCatatan(vaultDir)).filter(
    (b) =>
      b.diubah >= batasWaktu &&
      (b.path.startsWith('50-Percakapan/') || b.path.startsWith('00-Masuk/')) &&
      !MEMORI_INTI_KANDIDAT.includes(b.path)
  );

  let ditambahkan = 0;
  for (const berkas of berkasList.slice(0, 20)) {
    if (ditambahkan >= 10) break;
    const abs = catatanPath(vaultDir, berkas.path);
    if (!abs) continue;
    let isi = '';
    try {
      isi = await fs.readFile(abs, 'utf8');
    } catch {
      continue;
    }
    const bersih = isi.replace(FRONTMATTER_RE, '').replace(MEMORI_MARKER_RE, '');
    for (const barisMentah of bersih.split(/\r?\n/)) {
      if (ditambahkan >= 10) break;
      const baris = barisMentah
        .replace(/^[-*•>\d.)\s]+/, '')
        .replace(/\*\*|__|`/g, '')
        .trim();
      if (baris.length < 24 || baris.length > 220) continue;
      if (baris.startsWith('#') || baris.startsWith('|') || baris.startsWith('http')) continue;
      if (!SINYAL_USULAN_RE.test(baris)) continue;
      const norm = normalisasiBanding(baris);
      if (norm.length < 20 || sudahAda.has(norm) || (intiNorm && intiNorm.includes(norm.slice(0, 48)))) continue;

      sudahAda.add(norm);
      penyimpanan.usulan.unshift({
        id: `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        ringkasan: baris,
        sumber: berkas.path,
        tanggal: Date.now(),
        status: 'menunggu',
      });
      ditambahkan += 1;
    }
  }

  penyimpanan.terakhirDisaring = Date.now();
  penyimpanan.usulan = penyimpanan.usulan.slice(0, 60);
  await simpanPenyimpananUsulan(vaultDir, penyimpanan);
  return { ditambahkan, data: penyimpanan };
}

export async function setujuiUsulanMemori(vaultDir: string, id: string): Promise<UsulanMemoriItem | null> {
  const penyimpanan = await bacaPenyimpananUsulan(vaultDir);
  const target = penyimpanan.usulan.find((u) => u.id === id && u.status === 'menunggu');
  if (!target) return null;

  const absInti = catatanPath(vaultDir, DEFAULT_MEMORI_INTI_PATH);
  if (!absInti || !(await pastikanDalamVault(vaultDir, absInti))) return null;

  let isiInti = '';
  try {
    isiInti = await fs.readFile(absInti, 'utf8');
  } catch {
    isiInti = '# Memori Inti\n';
  }

  const tanggalStr = new Date().toISOString().slice(0, 10);
  const barisBaru = `- [${tanggalStr}] ${target.ringkasan}`;
  const headerBagian = '## Fakta & Keputusan Terverifikasi';
  const isiBaru = isiInti.includes(headerBagian)
    ? `${isiInti.trimEnd()}\n${barisBaru}\n`
    : `${isiInti.trimEnd()}\n\n${headerBagian}\n\n${barisBaru}\n`;

  await fs.writeFile(absInti, isiBaru, 'utf8');
  target.status = 'disetujui';
  await simpanPenyimpananUsulan(vaultDir, penyimpanan);
  cacheIndeks.delete(path.resolve(vaultDir));
  return target;
}

export async function abaikanUsulanMemori(vaultDir: string, id: string): Promise<boolean> {
  const penyimpanan = await bacaPenyimpananUsulan(vaultDir);
  const target = penyimpanan.usulan.find((u) => u.id === id && u.status === 'menunggu');
  if (!target) return false;
  target.status = 'diabaikan';
  await simpanPenyimpananUsulan(vaultDir, penyimpanan);
  return true;
}

/**
 * Catatan & Memori (Mini-Obsidian + AI) — pengelola vault Markdown Bos dengan
 * [[Wikilink]], Backlinks, #tag, Catatan Hari Ini, Template & Folder,
 * Checklist Interaktif, Toolbar Editor HP, Aksi "Tanya AI", dan Mini Graph View.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Dropdown, Input, Menu, Message, Modal } from '@arco-design/web-react';
import {
  ArrowLeft,
  Calendar,
  CloseSmall,
  ConnectionPoint,
  Editor,
  FolderOpen,
  LinkOne,
  Magic,
  MoreOne,
  Notebook,
  Plus,
  PreviewOpen,
  Search,
  TagOne,
} from '@icon-park/react';
import MarkdownView from '@renderer/components/Markdown';
import CatatanGraphModal from './CatatanGraphModal';
import {
  applyEditorSnippet,
  buildNoteAiPrompt,
  buildTemplateContent,
  CATATAN_TEMPLATES,
  getDailyNoteMeta,
  preprocessObsidianMarkdown,
  toggleChecklistInMarkdown,
  type AksiToolbarEditor,
  type ModeTanyaAiCatatan,
  type TemplateCatatanId,
} from './catatanUtils';

type Berkas = { path: string; diubah: number; ringkas?: string; tags?: string[]; links?: string[] };
type HasilCari = { path: string; judul: string; diubah: number; cuplikan: string; skor: number };
type UsulanMemori = { id: string; ringkasan: string; sumber: string; tanggal: number; status: string };
type TautanKeluar = { target: string; path: string | null; judul: string };
type TautanMasuk = { path: string; judul: string; cuplikan: string };
type InfoTautan = { path: string; tags: string[]; keluar: TautanKeluar[]; masuk: TautanMasuk[] };
type KategoriTab = 'catatan' | 'percakapan' | 'sistem' | 'arsip';

const MEMORI_INTI_PATH = '00-Memori-Inti.md';
const DRAFT_PREFIX = 'sorbit.catatan.draft:';
const TEMPLATE_MEMORI_INTI = `# Memori Inti

Isi poin singkat yang ingin selalu diingat AI di setiap chat (usahakan tetap ringkas):

- Preferensi: panggil saya Bos, jelaskan langkah demi langkah dengan bahasa Indonesia jelas.
- Proyek aktif: Sorbit, Tim Freelance Coding, Tim Trading (akun demo), Tim YouTube Shorts.
- Aturan penting: jangan jalankan aksi berisiko atau kirim pesan/order tanpa izin jelas.
`;

const label = (jalur: string): string => jalur.replace(/\.md$/i, '').split('/').pop() || jalur;
const folderMentah = (jalur: string): string => (jalur.includes('/') ? jalur.slice(0, jalur.lastIndexOf('/')) : '');

const labelFolder = (folder: string): string => {
  if (!folder) return 'Utama';
  if (folder === '00-Masuk') return 'Catatan Masuk';
  if (folder === '50-Percakapan') return 'Riwayat Percakapan';
  if (folder === '90-Sistem') return 'Panduan & Sistem';
  if (folder === '99-Arsip') return 'Arsip';
  return folder.replace(/^\d+-/, '').trim() || folder;
};

const kategoriDariPath = (jalur: string): KategoriTab => {
  if (jalur.startsWith('99-Arsip/')) return 'arsip';
  if (jalur.startsWith('50-Percakapan/')) return 'percakapan';
  if (jalur.startsWith('90-Sistem/')) return 'sistem';
  return 'catatan';
};

const pad2 = (n: number): string => String(n).padStart(2, '0');

function stempelWaktuLokal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}-${pad2(d.getMinutes())}`;
}

function sanitasiNamaLokal(nama: string): string {
  return nama
    .replace(/\.md$/i, '')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function formatTanggal(ms: number): string {
  return new Date(ms).toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function cocokkanPathCatatan(target: string, daftar: Berkas[]): string | null {
  const norm = target
    .trim()
    .replace(/\.md$/i, '')
    .replace(/^\/+/, '')
    .toLowerCase();
  if (!norm) return null;
  for (const f of daftar) {
    if (f.path.replace(/\.md$/i, '').toLowerCase() === norm) return f.path;
  }
  let cadanganArsip: string | null = null;
  for (const f of daftar) {
    if (label(f.path).toLowerCase() === norm) {
      if (!f.path.startsWith('99-Arsip/')) return f.path;
      if (!cadanganArsip) cadanganArsip = f.path;
    }
  }
  return cadanganArsip;
}

const TOOLBAR_ACTIONS: Array<{ key: AksiToolbarEditor; label: string; title: string }> = [
  { key: 'h2', label: 'H2', title: 'Subjudul' },
  { key: 'bold', label: 'B', title: 'Tebal' },
  { key: 'checklist', label: '☑ Tugas', title: 'Daftar ceklis (- [ ])' },
  { key: 'bullet', label: '• Poin', title: 'Daftar poin' },
  { key: 'tag', label: '#Tag', title: 'Sisipkan #tag' },
  { key: 'code', label: '</>', title: 'Kode inline' },
];

const CatatanPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [daftar, setDaftar] = useState<Berkas[]>([]);
  const [folderList, setFolderList] = useState<string[]>(['00-Masuk']);
  const [tab, setTab] = useState<KategoriTab>('catatan');
  const [tagAktif, setTagAktif] = useState<string | null>(null);
  const [cari, setCari] = useState('');
  const [hasilCari, setHasilCari] = useState<HasilCari[] | null>(null);
  const [sedangCari, setSedangCari] = useState(false);

  const [dipilih, setDipilih] = useState<string | null>(null);
  const [isi, setIsi] = useState('');
  const [isiAsli, setIsiAsli] = useState('');
  const [ubah, setUbah] = useState(false);
  const [pratinjauEdit, setPratinjauEdit] = useState(false);
  const [sibuk, setSibuk] = useState(false);
  const [tautanInfo, setTautanInfo] = useState<InfoTautan | null>(null);
  const [statusDraf, setStatusDraf] = useState('');

  // Modal & overlay
  const [modalJudul, setModalJudul] = useState(false);
  const [judulBaru, setJudulBaru] = useState('');
  const [menyimpanJudul, setMenyimpanJudul] = useState(false);

  const [modalBaru, setModalBaru] = useState(false);
  const [judulBuat, setJudulBuat] = useState('');
  const [folderBuat, setFolderBuat] = useState('00-Masuk');
  const [folderBaruKetik, setFolderBaruKetik] = useState('');
  const [templateBuat, setTemplateBuat] = useState<TemplateCatatanId>('kosong');
  const [membuatCatatan, setMembuatCatatan] = useState(false);

  const [modalPindah, setModalPindah] = useState(false);
  const [folderPindah, setFolderPindah] = useState('00-Masuk');
  const [folderPindahKetik, setFolderPindahKetik] = useState('');
  const [memindahkan, setMemindahkan] = useState(false);

  const [modalGraf, setModalGraf] = useState(false);
  const [pickerWikiTerbuka, setPickerWikiTerbuka] = useState(false);
  const [cariWiki, setCariWiki] = useState('');

  const [usulanList, setUsulanList] = useState<UsulanMemori[]>([]);
  const [menyaringUsulan, setMenyaringUsulan] = useState(false);

  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  const muatDaftar = useCallback(async () => {
    try {
      const [rDaftar, rFolder] = await Promise.all([
        fetch('/catatan-api/daftar', { cache: 'no-store' }),
        fetch('/catatan-api/folder', { cache: 'no-store' }).catch((): Response | null => null),
      ]);
      if (!rDaftar.ok) {
        Message.error('Daftar catatan gagal dibaca.');
        return;
      }
      setDaftar((await rDaftar.json()) as Berkas[]);
      if (rFolder && rFolder.ok) {
        const dataFolder = (await rFolder.json()) as { folders?: string[] };
        if (Array.isArray(dataFolder.folders) && dataFolder.folders.length > 0) {
          setFolderList(dataFolder.folders);
        }
      }
    } catch {
      Message.error('Tidak bisa terhubung ke layanan catatan.');
    }
  }, []);

  const muatTautan = useCallback(async (jalur: string) => {
    try {
      const r = await fetch('/catatan-api/tautan?path=' + encodeURIComponent(jalur), { cache: 'no-store' });
      if (!r.ok) {
        setTautanInfo(null);
        return;
      }
      setTautanInfo((await r.json()) as InfoTautan);
    } catch {
      setTautanInfo(null);
    }
  }, []);

  const muatUsulan = useCallback(async () => {
    try {
      const r = await fetch('/catatan-api/usulan', { cache: 'no-store' });
      if (!r.ok) return;
      const data = (await r.json()) as { usulan?: UsulanMemori[] };
      if (Array.isArray(data.usulan)) setUsulanList(data.usulan);
    } catch {
      // Abaikan bila server belum mendukung endpoint usulan
    }
  }, []);

  const jalankanSaringUsulan = useCallback(async () => {
    setMenyaringUsulan(true);
    try {
      const r = await fetch('/catatan-api/usulan/saring', { method: 'POST' });
      if (!r.ok) {
        Message.error('Gagal menyaring usulan memori.');
        return;
      }
      const data = (await r.json()) as { ditambahkan?: number; usulan?: UsulanMemori[] };
      if (Array.isArray(data.usulan)) setUsulanList(data.usulan);
      Message.success(
        data.ditambahkan && data.ditambahkan > 0
          ? `Ditemukan ${data.ditambahkan} usulan fakta baru untuk Memori Inti.`
          : 'Tidak ada fakta baru yang belum tercatat.'
      );
    } catch {
      Message.error('Tidak bisa terhubung ke layanan penyaring memori.');
    } finally {
      setMenyaringUsulan(false);
    }
  }, []);

  const setujuiUsulan = useCallback(
    async (id: string) => {
      try {
        const r = await fetch('/catatan-api/usulan/setujui', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id }),
        });
        if (!r.ok) {
          Message.error('Gagal menyetujui usulan.');
          return;
        }
        setUsulanList((prev) => prev.filter((item) => item.id !== id));
        Message.success('Ditambahkan ke Memori Inti.');
        void muatDaftar();
      } catch {
        Message.error('Gagal menyimpan ke Memori Inti.');
      }
    },
    [muatDaftar]
  );

  const abaikanUsulan = useCallback(async (id: string) => {
    try {
      const r = await fetch('/catatan-api/usulan/abaikan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      if (r.ok) {
        setUsulanList((prev) => prev.filter((item) => item.id !== id));
      }
    } catch {
      Message.error('Gagal mengabaikan usulan.');
    }
  }, []);

  useEffect(() => {
    void muatDaftar();
    void muatUsulan();
  }, [muatDaftar, muatUsulan]);

  const buka = useCallback(
    async (jalur: string, modeUbah = false) => {
      setSibuk(true);
      setPratinjauEdit(false);
      setPickerWikiTerbuka(false);
      try {
        const r = await fetch('/catatan-api/isi?path=' + encodeURIComponent(jalur), { cache: 'no-store' });
        const teks = r.ok ? ((await r.json()) as { isi: string }).isi : '# Gagal membuka catatan';
        let teksAwal = teks;
        let adaDraf = false;
        try {
          const draf = sessionStorage.getItem(`${DRAFT_PREFIX}${jalur}`);
          if (draf !== null && draf !== teks) {
            teksAwal = draf;
            adaDraf = true;
          }
        } catch {
          // Abaikan batasan storage
        }
        setIsi(teksAwal);
        setIsiAsli(teks);
        setDipilih(jalur);
        setUbah(modeUbah || adaDraf);
        setStatusDraf(adaDraf ? 'Draf belum tersimpan dipulihkan' : '');
        setSearchParams({ path: jalur }, { replace: true });
        void muatTautan(jalur);
      } finally {
        setSibuk(false);
      }
    },
    [muatTautan, setSearchParams]
  );

  // Auto-simpan draf lokal saat mengetik agar tidak hilang jika berpindah aplikasi
  useEffect(() => {
    if (!dipilih || !ubah) return;
    if (isi === isiAsli) {
      try {
        sessionStorage.removeItem(`${DRAFT_PREFIX}${dipilih}`);
      } catch {
        // Abaikan
      }
      setStatusDraf('');
      return;
    }
    const timer = setTimeout(() => {
      try {
        sessionStorage.setItem(`${DRAFT_PREFIX}${dipilih}`, isi);
        setStatusDraf('Draf lokal aman');
      } catch {
        // Abaikan
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [dipilih, isi, isiAsli, ubah]);

  // Buka catatan otomatis bila datang dari tautan ?path=... (mis. klik badge Memori di chat)
  const pathParam = searchParams.get('path');
  useEffect(() => {
    if (pathParam && pathParam !== dipilih) {
      void buka(pathParam);
    }
  }, [pathParam, dipilih, buka]);

  // Pencarian isi + judul berkas lewat server (debounce 200ms)
  useEffect(() => {
    const k = cari.trim();
    if (!k) {
      setHasilCari(null);
      setSedangCari(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSedangCari(true);
      try {
        const r = await fetch('/catatan-api/cari?q=' + encodeURIComponent(k), {
          signal: controller.signal,
        });
        if (r.ok) {
          const data = (await r.json()) as { hasil?: HasilCari[] };
          setHasilCari(Array.isArray(data.hasil) ? data.hasil : []);
        }
      } catch {
        // Abaikan pembatalan saat pengguna masih mengetik
      } finally {
        setSedangCari(false);
      }
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [cari]);

  const tutupRinci = useCallback(() => {
    setDipilih(null);
    setUbah(false);
    setPratinjauEdit(false);
    setTautanInfo(null);
    setStatusDraf('');
    setSearchParams({}, { replace: true });
  }, [setSearchParams]);

  const simpan = useCallback(async () => {
    if (!dipilih) return;
    setSibuk(true);
    try {
      const r = await fetch('/catatan-api/simpan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: dipilih, isi }),
      });
      if (!r.ok) {
        Message.error('Gagal menyimpan catatan.');
        return;
      }
      try {
        sessionStorage.removeItem(`${DRAFT_PREFIX}${dipilih}`);
      } catch {
        // Abaikan
      }
      setIsiAsli(isi);
      setUbah(false);
      setPratinjauEdit(false);
      setStatusDraf('');
      Message.success('Catatan tersimpan.');
      void muatDaftar();
      void muatTautan(dipilih);
    } finally {
      setSibuk(false);
    }
  }, [dipilih, isi, muatDaftar, muatTautan]);

  const buatCatatanDariModal = useCallback(async () => {
    setMembuatCatatan(true);
    try {
      const folderTujuan = (folderBaruKetik.trim() || folderBuat || '00-Masuk').replace(/^\/+|\/+$/g, '');
      const waktu = stempelWaktuLokal();
      const namaBersih = sanitasiNamaLokal(judulBuat) || `${waktu} catatan baru`;
      const jalurAwal = folderTujuan ? `${folderTujuan}/${namaBersih}.md` : `${namaBersih}.md`;
      const isiAwal = buildTemplateContent(templateBuat, judulBuat.trim() || namaBersih);

      const r = await fetch('/catatan-api/simpan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: jalurAwal, isi: isiAwal, buatBaru: true }),
      });
      if (!r.ok) {
        Message.error('Gagal membuat catatan baru.');
        return;
      }
      const data = (await r.json()) as { path?: string };
      const jalurFinal = data.path || jalurAwal;
      setModalBaru(false);
      setJudulBuat('');
      setFolderBaruKetik('');
      setTemplateBuat('kosong');
      await muatDaftar();
      void buka(jalurFinal, true);
    } finally {
      setMembuatCatatan(false);
    }
  }, [buka, folderBaruKetik, folderBuat, judulBuat, muatDaftar, templateBuat]);

  const bukaCatatanHariIni = useCallback(async () => {
    const daily = getDailyNoteMeta();
    setSibuk(true);
    try {
      const cek = await fetch('/catatan-api/isi?path=' + encodeURIComponent(daily.path), { cache: 'no-store' });
      if (cek.ok) {
        await buka(daily.path, false);
        return;
      }
      const isiAwal = buildTemplateContent('harian', `Catatan ${daily.tanggalIso}`);
      const buat = await fetch('/catatan-api/simpan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: daily.path, isi: isiAwal, buatBaru: true }),
      });
      if (!buat.ok) {
        Message.error('Gagal membuat Catatan Hari Ini.');
        return;
      }
      const data = (await buat.json()) as { path?: string };
      await muatDaftar();
      await buka(data.path || daily.path, true);
      Message.success(`Catatan Hari Ini (${daily.tanggalIso}) siap.`);
    } finally {
      setSibuk(false);
    }
  }, [buka, muatDaftar]);

  const bukaAtauBuatWikilink = useCallback(
    (target: string) => {
      const bersih = target.trim();
      if (!bersih) return;
      const cocok = cocokkanPathCatatan(bersih, daftar);
      if (cocok) {
        void buka(cocok, false);
        return;
      }
      const folderSaatIni = dipilih && !dipilih.startsWith('99-Arsip/') && !dipilih.startsWith('50-Percakapan/') && !dipilih.startsWith('90-Sistem/')
        ? folderMentah(dipilih) || '00-Masuk'
        : '00-Masuk';
      const namaBaru = sanitasiNamaLokal(bersih) || 'catatan-baru';
      const jalurBaru = `${folderSaatIni}/${namaBaru}.md`;
      Modal.confirm({
        title: `Buat catatan "${namaBaru}"?`,
        content: `Catatan [[${bersih}]] belum ada. Buat sekarang di folder ${labelFolder(folderSaatIni)}?`,
        okText: 'Buat & Buka',
        cancelText: 'Batal',
        onOk: async () => {
          const isiAwal = `# ${namaBaru}\n\n${dipilih ? `Terkait: [[${label(dipilih)}]]\n\n` : ''}`;
          const r = await fetch('/catatan-api/simpan', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: jalurBaru, isi: isiAwal, buatBaru: true }),
          });
          if (!r.ok) {
            Message.error('Gagal membuat catatan tujuan.');
            return;
          }
          const data = (await r.json()) as { path?: string };
          await muatDaftar();
          await buka(data.path || jalurBaru, true);
        },
      });
    },
    [buka, daftar, dipilih, muatDaftar]
  );

  const handleInternalLinkClick = useCallback(
    (href: string): boolean => {
      if (href.startsWith('#sorbit-wiki/')) {
        const target = decodeURIComponent(href.slice('#sorbit-wiki/'.length));
        bukaAtauBuatWikilink(target);
        return true;
      }
      if (href.startsWith('#sorbit-tag/')) {
        const tag = decodeURIComponent(href.slice('#sorbit-tag/'.length)).toLowerCase();
        tutupRinci();
        setTab('catatan');
        setTagAktif(tag);
        return true;
      }
      return false;
    },
    [bukaAtauBuatWikilink, tutupRinci]
  );

  const handleCheckboxToggle = useCallback(
    async (checkboxIndex: number, _checked: boolean, line?: number) => {
      if (!dipilih) return;
      const sebelumnya = isi;
      const sesudahnya = toggleChecklistInMarkdown(sebelumnya, checkboxIndex, line);
      if (sesudahnya === sebelumnya) return;
      setIsi(sesudahnya);
      setIsiAsli(sesudahnya);
      try {
        const r = await fetch('/catatan-api/simpan', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: dipilih, isi: sesudahnya }),
        });
        if (!r.ok) {
          setIsi(sebelumnya);
          setIsiAsli(sebelumnya);
          Message.error('Gagal menyimpan perubahan checklist.');
          return;
        }
        void muatDaftar();
      } catch {
        setIsi(sebelumnya);
        setIsiAsli(sebelumnya);
        Message.error('Koneksi terputus saat menyimpan checklist.');
      }
    },
    [dipilih, isi, muatDaftar]
  );

  const kirimKeAi = useCallback(
    (mode: ModeTanyaAiCatatan) => {
      if (!dipilih) return;
      const judul = dipilih === MEMORI_INTI_PATH ? 'Memori Inti' : label(dipilih);
      const prompt = buildNoteAiPrompt(mode, judul, dipilih, isi);
      navigate('/guid', {
        state: {
          prefillPrompt: prompt,
          focusPrefill: true,
        },
      });
    },
    [dipilih, isi, navigate]
  );

  const jalankanToolbar = useCallback(
    (aksi: AksiToolbarEditor) => {
      const el = editorRef.current;
      const start = el?.selectionStart ?? isi.length;
      const end = el?.selectionEnd ?? start;
      const { nextText, nextCursorStart, nextCursorEnd } = applyEditorSnippet(isi, start, end, aksi);
      setIsi(nextText);
      requestAnimationFrame(() => {
        if (!editorRef.current) return;
        editorRef.current.focus();
        editorRef.current.setSelectionRange(nextCursorStart, nextCursorEnd);
      });
    },
    [isi]
  );

  const sisipkanWikilinkCatatan = useCallback(
    (judulCatatan: string) => {
      const el = editorRef.current;
      const start = el?.selectionStart ?? isi.length;
      const end = el?.selectionEnd ?? start;
      const token = `[[${judulCatatan}]]`;
      const nextText = `${isi.slice(0, start)}${token}${isi.slice(end)}`;
      setIsi(nextText);
      setPickerWikiTerbuka(false);
      setCariWiki('');
      requestAnimationFrame(() => {
        if (!editorRef.current) return;
        const pos = start + token.length;
        editorRef.current.focus();
        editorRef.current.setSelectionRange(pos, pos);
      });
    },
    [isi]
  );

  const bukaMemoriInti = useCallback(async () => {
    setSibuk(true);
    try {
      const cek = await fetch('/catatan-api/isi?path=' + encodeURIComponent(MEMORI_INTI_PATH), { cache: 'no-store' });
      if (cek.ok) {
        await buka(MEMORI_INTI_PATH, false);
        return;
      }
      const buat = await fetch('/catatan-api/simpan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: MEMORI_INTI_PATH, isi: TEMPLATE_MEMORI_INTI, buatBaru: true }),
      });
      if (buat.ok) {
        await muatDaftar();
        await buka(MEMORI_INTI_PATH, true);
      } else {
        Message.error('Gagal menyiapkan Memori Inti.');
      }
    } finally {
      setSibuk(false);
    }
  }, [buka, muatDaftar]);

  const jalankanUbahJudul = useCallback(async () => {
    if (!dipilih || !judulBaru.trim()) return;
    setMenyimpanJudul(true);
    try {
      const r = await fetch('/catatan-api/ubah-nama', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: dipilih, namaBaru: judulBaru.trim() }),
      });
      if (r.status === 409) {
        Message.warning('Sudah ada catatan dengan judul yang sama di folder ini.');
        return;
      }
      if (!r.ok) {
        Message.error('Gagal mengubah judul catatan.');
        return;
      }
      const data = (await r.json()) as { path?: string };
      const jalurBaru = data.path || dipilih;
      setDipilih(jalurBaru);
      setSearchParams({ path: jalurBaru }, { replace: true });
      setModalJudul(false);
      Message.success('Judul catatan diperbarui.');
      void muatDaftar();
      void muatTautan(jalurBaru);
    } finally {
      setMenyimpanJudul(false);
    }
  }, [dipilih, judulBaru, muatDaftar, muatTautan, setSearchParams]);

  const jalankanPindahFolder = useCallback(async () => {
    if (!dipilih) return;
    setMemindahkan(true);
    try {
      const tujuan = (folderPindahKetik.trim() || folderPindah).replace(/^\/+|\/+$/g, '');
      const r = await fetch('/catatan-api/pindah', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: dipilih, folderTujuan: tujuan }),
      });
      if (!r.ok) {
        Message.error('Gagal memindahkan folder catatan.');
        return;
      }
      const data = (await r.json()) as { path?: string };
      const jalurBaru = data.path || dipilih;
      setDipilih(jalurBaru);
      setSearchParams({ path: jalurBaru }, { replace: true });
      setModalPindah(false);
      setFolderPindahKetik('');
      Message.success(`Dipindahkan ke ${labelFolder(folderMentah(jalurBaru))}.`);
      void muatDaftar();
      void muatTautan(jalurBaru);
    } finally {
      setMemindahkan(false);
    }
  }, [dipilih, folderPindah, folderPindahKetik, muatDaftar, muatTautan, setSearchParams]);

  const arsipkan = useCallback(() => {
    if (!dipilih) return;
    const nama = label(dipilih);
    Modal.confirm({
      title: 'Arsipkan catatan ini?',
      content: `"${nama}" akan dipindahkan ke folder Arsip (tidak dihapus permanen) dan tidak lagi dipakai sebagai memori otomatis AI.`,
      okText: 'Arsipkan',
      cancelText: 'Batal',
      onOk: async () => {
        const r = await fetch('/catatan-api/arsip', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: dipilih }),
        });
        if (!r.ok) {
          Message.error('Gagal mengarsipkan catatan.');
          return;
        }
        Message.success('Dipindahkan ke Arsip.');
        tutupRinci();
        await muatDaftar();
      },
    });
  }, [dipilih, muatDaftar, tutupRinci]);

  const pulihkanDariArsip = useCallback(async () => {
    if (!dipilih || !dipilih.startsWith('99-Arsip/')) return;
    setSibuk(true);
    try {
      const r = await fetch('/catatan-api/pulihkan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: dipilih }),
      });
      if (!r.ok) {
        Message.error('Gagal memulihkan catatan dari Arsip.');
        return;
      }
      const data = (await r.json()) as { path?: string };
      const jalurBaru = data.path || dipilih;
      setDipilih(jalurBaru);
      setSearchParams({ path: jalurBaru }, { replace: true });
      Message.success('Dipulihkan ke Catatan Masuk (aktif lagi sebagai memori AI).');
      void muatDaftar();
      void muatTautan(jalurBaru);
    } finally {
      setSibuk(false);
    }
  }, [dipilih, muatDaftar, muatTautan, setSearchParams]);

  const memoriIntiItem = useMemo(() => daftar.find((f) => f.path === MEMORI_INTI_PATH) ?? null, [daftar]);
  const daftarTanpaInti = useMemo(() => daftar.filter((f) => f.path !== MEMORI_INTI_PATH), [daftar]);

  // Kumpulkan semua #tag dari catatan non-arsip, urutkan dari paling sering dipakai
  const semuaTag = useMemo(() => {
    const hitung = new Map<string, number>();
    for (const f of daftar) {
      if (f.path.startsWith('99-Arsip/')) continue;
      for (const t of f.tags ?? []) {
        hitung.set(t, (hitung.get(t) ?? 0) + 1);
      }
    }
    return [...hitung.entries()]
      .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 24);
  }, [daftar]);

  const hitunganTab = useMemo(() => {
    const counts: Record<KategoriTab, number> = { catatan: 0, percakapan: 0, sistem: 0, arsip: 0 };
    for (const f of daftarTanpaInti) {
      counts[kategoriDariPath(f.path)] += 1;
    }
    return counts;
  }, [daftarTanpaInti]);

  const kelompokAktif = useMemo(() => {
    const peta = new Map<string, Berkas[]>();
    for (const f of daftarTanpaInti) {
      if (tagAktif) {
        if (f.path.startsWith('99-Arsip/')) continue;
        if (!(f.tags ?? []).includes(tagAktif)) continue;
      } else if (kategoriDariPath(f.path) !== tab) {
        continue;
      }
      const k = folderMentah(f.path);
      peta.set(k, [...(peta.get(k) ?? []), f]);
    }
    return [...peta.entries()].toSorted(([a], [b]) => a.localeCompare(b));
  }, [daftarTanpaInti, tab, tagAktif]);

  const kandidatWikilink = useMemo(() => {
    const q = cariWiki.trim().toLowerCase();
    return daftar
      .filter((f) => !f.path.startsWith('99-Arsip/') && f.path !== dipilih)
      .filter((f) => !q || label(f.path).toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
      .slice(0, 12);
  }, [cariWiki, daftar, dipilih]);

  const markdownSiapBaca = useMemo(() => preprocessObsidianMarkdown(isi), [isi]);

  // ===== TAMPILAN RINCI / EDITOR =====
  if (dipilih) {
    const adalahInti = dipilih === MEMORI_INTI_PATH;
    const sudahArsip = dipilih.startsWith('99-Arsip/');
    const menuTanyaAi = (
      <Menu onClickMenuItem={(key) => kirimKeAi(key as ModeTanyaAiCatatan)}>
        <Menu.Item key='diskusi'>Diskusikan catatan ini</Menu.Item>
        <Menu.Item key='rangkum'>Rangkum poin inti</Menu.Item>
        <Menu.Item key='tugas'>Ubah jadi daftar tugas</Menu.Item>
        <Menu.Item key='kembangkan'>Kembangkan & pertajam ide</Menu.Item>
      </Menu>
    );
    const menuLainnya = (
      <Menu
        onClickMenuItem={(key) => {
          if (key === 'judul') {
            setJudulBaru(label(dipilih));
            setModalJudul(true);
          } else if (key === 'pindah') {
            setFolderPindah(folderMentah(dipilih) || '00-Masuk');
            setFolderPindahKetik('');
            setModalPindah(true);
          } else if (key === 'graf') {
            setModalGraf(true);
          } else if (key === 'arsip') {
            arsipkan();
          } else if (key === 'pulihkan') {
            void pulihkanDariArsip();
          }
        }}
      >
        {!adalahInti && <Menu.Item key='judul'>Ubah Judul</Menu.Item>}
        {!adalahInti && !sudahArsip && <Menu.Item key='pindah'>Pindah Folder</Menu.Item>}
        <Menu.Item key='graf'>Lihat di Peta Catatan</Menu.Item>
        {!adalahInti && !sudahArsip && <Menu.Item key='arsip'>Arsipkan</Menu.Item>}
        {sudahArsip && <Menu.Item key='pulihkan'>Pulihkan dari Arsip</Menu.Item>}
      </Menu>
    );

    return (
      <div className='flex flex-col h-full min-h-0 bg-1'>
        {/* Header Rinci */}
        <div className='shrink-0 border-b border-solid border-[var(--color-border-2)] px-12px py-10px'>
          <div className='max-w-820px mx-auto flex items-center gap-8px'>
            <button
              type='button'
              className='size-34px flex items-center justify-center cursor-pointer rd-8px bg-transparent border-none text-t-primary hover:bg-fill-3 shrink-0'
              onClick={tutupRinci}
              aria-label='Kembali ke daftar catatan'
            >
              <ArrowLeft theme='outline' size='18' fill='currentColor' />
            </button>
            <div className='flex-1 min-w-0'>
              <div className='text-15px font-[600] text-t-primary truncate' title={dipilih}>
                {adalahInti ? 'Memori Inti' : label(dipilih)}
              </div>
              <div className='text-11px text-t-tertiary truncate'>
                {adalahInti ? 'Selalu diingat AI di setiap chat' : labelFolder(folderMentah(dipilih))}
                {statusDraf ? ` · ${statusDraf}` : ''}
              </div>
            </div>
            {ubah ? (
              <div className='flex items-center gap-6px shrink-0'>
                <Button
                  size='small'
                  type='secondary'
                  icon={<PreviewOpen theme='outline' size='14' fill='currentColor' />}
                  onClick={() => setPratinjauEdit((p) => !p)}
                >
                  {pratinjauEdit ? 'Edit' : 'Lihat'}
                </Button>
                <Button
                  size='small'
                  type='secondary'
                  onClick={() => {
                    try {
                      sessionStorage.removeItem(`${DRAFT_PREFIX}${dipilih}`);
                    } catch {
                      // Abaikan
                    }
                    setIsi(isiAsli);
                    setUbah(false);
                    setPratinjauEdit(false);
                    setStatusDraf('');
                  }}
                >
                  Batal
                </Button>
                <Button size='small' type='primary' loading={sibuk} onClick={() => void simpan()}>
                  Simpan
                </Button>
              </div>
            ) : (
              <div className='flex items-center gap-6px shrink-0'>
                <Dropdown droplist={menuTanyaAi} trigger='click' position='br'>
                  <Button
                    size='small'
                    type='secondary'
                    icon={<Magic theme='outline' size='14' fill='currentColor' />}
                  >
                    Tanya AI
                  </Button>
                </Dropdown>
                <Button
                  size='small'
                  type='primary'
                  icon={<Editor theme='outline' size='14' fill='currentColor' />}
                  onClick={() => setUbah(true)}
                >
                  Ubah
                </Button>
                <Dropdown droplist={menuLainnya} trigger='click' position='br'>
                  <button
                    type='button'
                    className='size-28px inline-flex items-center justify-center rd-8px bg-fill-2 border border-solid border-[var(--color-border-2)] text-t-primary cursor-pointer hover:bg-fill-3'
                    aria-label='Opsi lainnya'
                  >
                    <MoreOne theme='outline' size='16' fill='currentColor' />
                  </button>
                </Dropdown>
              </div>
            )}
          </div>
        </div>

        {ubah ? (
          <div className='flex-1 min-h-0 max-w-820px w-full mx-auto flex flex-col p-12px gap-8px'>
            {/* Toolbar Editor HP */}
            {!pratinjauEdit && (
              <div className='flex flex-col gap-6px shrink-0'>
                <div className='flex items-center gap-6px overflow-x-auto pb-2px'>
                  {TOOLBAR_ACTIONS.map((item) => (
                    <button
                      key={item.key}
                      type='button'
                      title={item.title}
                      className='shrink-0 px-10px h-30px rd-8px text-12px font-[500] bg-fill-2 text-t-primary border border-solid border-[var(--color-border-2)] cursor-pointer hover:bg-fill-3 active:scale-97 transition-transform'
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => jalankanToolbar(item.key)}
                    >
                      {item.label}
                    </button>
                  ))}
                  <button
                    type='button'
                    title='Sisipkan tautan [[Catatan]]'
                    className='shrink-0 inline-flex items-center gap-4px px-10px h-30px rd-8px text-12px font-[500] cursor-pointer border border-solid transition-colors'
                    style={{
                      background: pickerWikiTerbuka ? 'var(--color-primary-6)' : 'var(--color-fill-2)',
                      color: pickerWikiTerbuka ? '#fff' : 'var(--color-text-1)',
                      borderColor: pickerWikiTerbuka ? 'var(--color-primary-6)' : 'var(--color-border-2)',
                    }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setPickerWikiTerbuka((v) => !v)}
                  >
                    <LinkOne theme='outline' size='13' fill='currentColor' />
                    <span>[[Link]]</span>
                  </button>
                </div>

                {/* Pemilih Cepat [[Wikilink]] */}
                {pickerWikiTerbuka && (
                  <div className='p-8px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] flex flex-col gap-6px'>
                    <div className='flex items-center gap-6px'>
                      <input
                        className='flex-1 px-8px h-28px rd-6px bg-fill-1 border border-solid border-[var(--color-border-2)] text-12px text-t-primary outline-none'
                        placeholder='Cari catatan untuk ditautkan…'
                        value={cariWiki}
                        onChange={(e) => setCariWiki(e.target.value)}
                      />
                      <Button
                        size='mini'
                        type='secondary'
                        onClick={() => {
                          jalankanToolbar('wikilink');
                          setPickerWikiTerbuka(false);
                        }}
                      >
                        Ketik Manual
                      </Button>
                    </div>
                    <div className='flex items-center gap-6px flex-wrap max-h-110px overflow-y-auto'>
                      {kandidatWikilink.map((f) => (
                        <button
                          key={f.path}
                          type='button'
                          className='px-8px py-3px rd-6px text-11px bg-fill-1 text-t-primary border border-solid border-[var(--color-border-2)] cursor-pointer hover:bg-fill-3'
                          onClick={() => sisipkanWikilinkCatatan(label(f.path))}
                        >
                          [[{label(f.path)}]]
                        </button>
                      ))}
                      {kandidatWikilink.length === 0 && (
                        <span className='text-11px text-t-tertiary'>Tidak ada catatan cocok — klik Ketik Manual.</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {pratinjauEdit ? (
              <div className='flex-1 min-h-0 overflow-y-auto p-12px rd-10px bg-fill-1 border border-solid border-[var(--color-border-2)]'>
                <MarkdownView onInternalLinkClick={handleInternalLinkClick}>{markdownSiapBaca}</MarkdownView>
              </div>
            ) : (
              <textarea
                ref={editorRef}
                className='flex-1 min-h-0 w-full p-14px rd-10px bg-fill-1 border border-solid border-[var(--color-border-2)] text-14px leading-7 text-t-primary outline-none resize-none font-mono'
                value={isi}
                onChange={(e) => setIsi(e.target.value)}
                spellCheck={false}
              />
            )}
          </div>
        ) : (
          <div className='flex-1 min-h-0 overflow-y-auto px-16px py-14px pb-32px'>
            <div className='max-w-760px mx-auto flex flex-col gap-16px'>
              {/* Baris Tag Catatan Aktif */}
              {tautanInfo && tautanInfo.tags.length > 0 && (
                <div className='flex items-center gap-6px flex-wrap'>
                  {tautanInfo.tags.map((tag) => (
                    <button
                      key={tag}
                      type='button'
                      className='px-8px py-2px rd-999px text-11px font-[500] cursor-pointer border border-solid'
                      style={{
                        background: 'rgba(56, 189, 248, 0.12)',
                        borderColor: 'rgba(56, 189, 248, 0.3)',
                        color: '#7dd3fc',
                      }}
                      onClick={() => {
                        tutupRinci();
                        setTab('catatan');
                        setTagAktif(tag);
                      }}
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              )}

              {/* Isi Markdown dengan [[Wikilink]] & Checklist Interaktif */}
              <div className='text-14px leading-7'>
                <MarkdownView
                  onInternalLinkClick={handleInternalLinkClick}
                  onCheckboxToggle={(idx, checked, line) => void handleCheckboxToggle(idx, checked, line)}
                >
                  {markdownSiapBaca}
                </MarkdownView>
              </div>

              {/* Panel Tautan Keluar & Backlinks (Mini-Obsidian) */}
              {tautanInfo && (tautanInfo.masuk.length > 0 || tautanInfo.keluar.length > 0) && (
                <div className='mt-8px pt-14px border-t border-solid border-[var(--color-border-2)] flex flex-col gap-12px'>
                  {tautanInfo.masuk.length > 0 && (
                    <div className='flex flex-col gap-6px'>
                      <div className='flex items-center gap-6px text-12px font-[600] text-t-secondary uppercase tracking-wide'>
                        <LinkOne theme='outline' size='13' fill='currentColor' />
                        <span>Terhubung dari · Backlinks ({tautanInfo.masuk.length})</span>
                      </div>
                      <div className='flex flex-col gap-6px'>
                        {tautanInfo.masuk.map((item) => (
                          <div
                            key={item.path}
                            className='p-10px rd-10px cursor-pointer bg-fill-1 border border-solid border-[var(--color-border-2)] hover:bg-fill-2 transition-colors'
                            onClick={() => void buka(item.path)}
                          >
                            <div className='flex items-center justify-between gap-8px'>
                              <span className='text-13px font-[600] text-t-primary truncate'>{item.judul}</span>
                              <span className='text-10px text-t-tertiary shrink-0'>
                                {labelFolder(folderMentah(item.path))}
                              </span>
                            </div>
                            {item.cuplikan && (
                              <div className='text-12px text-t-secondary mt-3px line-clamp-2'>{item.cuplikan}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {tautanInfo.keluar.length > 0 && (
                    <div className='flex flex-col gap-6px'>
                      <div className='text-12px font-[600] text-t-secondary uppercase tracking-wide'>
                        Tautan di catatan ini ({tautanInfo.keluar.length})
                      </div>
                      <div className='flex items-center gap-6px flex-wrap'>
                        {tautanInfo.keluar.map((item) => (
                          <button
                            key={item.target}
                            type='button'
                            className='px-10px py-4px rd-8px text-12px cursor-pointer border border-solid transition-colors'
                            style={{
                              background: item.path
                                ? 'rgba(var(--sorbit-accent-rgb, 139, 92, 246), 0.14)'
                                : 'var(--color-fill-2)',
                              borderColor: item.path
                                ? 'rgba(var(--sorbit-accent-rgb, 139, 92, 246), 0.35)'
                                : 'var(--color-border-2)',
                              color: item.path ? 'var(--sorbit-accent-text, var(--color-text-1))' : 'var(--color-text-2)',
                            }}
                            onClick={() => {
                              if (item.path) void buka(item.path);
                              else bukaAtauBuatWikilink(item.target);
                            }}
                          >
                            {item.path ? item.judul : `+ Buat: ${item.target}`}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Modal Ubah Judul */}
        <Modal
          visible={modalJudul}
          title='Ubah Judul Catatan'
          okText='Simpan'
          cancelText='Batal'
          confirmLoading={menyimpanJudul}
          onOk={() => void jalankanUbahJudul()}
          onCancel={() => setModalJudul(false)}
          style={{ width: 'min(420px, 92vw)' }}
          unmountOnExit
        >
          <Input
            value={judulBaru}
            onChange={setJudulBaru}
            placeholder='Masukkan judul baru...'
            maxLength={80}
            onPressEnter={() => void jalankanUbahJudul()}
            autoFocus
          />
        </Modal>

        {/* Modal Pindah Folder */}
        <Modal
          visible={modalPindah}
          title='Pindah ke Folder Lain'
          okText='Pindahkan'
          cancelText='Batal'
          confirmLoading={memindahkan}
          onOk={() => void jalankanPindahFolder()}
          onCancel={() => setModalPindah(false)}
          style={{ width: 'min(440px, 92vw)' }}
          unmountOnExit
        >
          <div className='flex flex-col gap-12px'>
            <div className='flex items-center gap-6px flex-wrap'>
              {folderList.map((f) => {
                const aktif = !folderPindahKetik.trim() && folderPindah === f;
                return (
                  <button
                    key={f}
                    type='button'
                    className='px-10px py-6px rd-8px text-12px cursor-pointer border border-solid transition-colors'
                    style={{
                      background: aktif ? 'var(--color-primary-6)' : 'var(--color-fill-2)',
                      color: aktif ? '#fff' : 'var(--color-text-1)',
                      borderColor: aktif ? 'var(--color-primary-6)' : 'var(--color-border-2)',
                    }}
                    onClick={() => {
                      setFolderPindah(f);
                      setFolderPindahKetik('');
                    }}
                  >
                    {labelFolder(f)}
                  </button>
                );
              })}
            </div>
            <div>
              <div className='text-11px text-t-secondary mb-4px'>Atau ketik nama folder baru:</div>
              <Input
                value={folderPindahKetik}
                onChange={setFolderPindahKetik}
                placeholder='Contoh: 60-Riset atau Proyek Baru'
                maxLength={60}
              />
            </div>
          </div>
        </Modal>

        <CatatanGraphModal
          visible={modalGraf}
          activePath={dipilih}
          onClose={() => setModalGraf(false)}
          onSelectNote={(p) => void buka(p)}
        />
      </div>
    );
  }

  // ===== TAMPILAN DAFTAR UTAMA =====
  const tabList: Array<{ key: KategoriTab; label: string; count: number }> = [
    { key: 'catatan', label: 'Catatan', count: hitunganTab.catatan },
    { key: 'percakapan', label: 'Percakapan', count: hitunganTab.percakapan },
    { key: 'sistem', label: 'Sistem', count: hitunganTab.sistem },
    { key: 'arsip', label: 'Arsip', count: hitunganTab.arsip },
  ];

  return (
    <div className='flex flex-col h-full min-h-0 bg-1'>
      {/* Header */}
      <div className='shrink-0 border-b border-solid border-[var(--color-border-2)] px-14px py-12px'>
        <div className='max-w-820px mx-auto flex items-center gap-8px flex-wrap'>
          <div className='flex-1 min-w-140px'>
            <div className='text-16px font-[600] text-t-primary leading-tight'>Catatan & Memori</div>
            <div className='text-11px text-t-secondary mt-2px'>
              Mini-Obsidian + AI · otomatis diingat saat relevan
            </div>
          </div>
          <div className='flex items-center gap-6px shrink-0'>
            <Button
              type='secondary'
              size='small'
              icon={<Calendar theme='outline' size='14' fill='currentColor' />}
              onClick={() => void bukaCatatanHariIni()}
            >
              Hari Ini
            </Button>
            <Button
              type='secondary'
              size='small'
              icon={<ConnectionPoint theme='outline' size='14' fill='currentColor' />}
              onClick={() => setModalGraf(true)}
            >
              Peta
            </Button>
            <Button
              type='primary'
              size='small'
              icon={<Plus theme='outline' size='14' fill='currentColor' />}
              onClick={() => {
                setJudulBuat('');
                setFolderBuat('00-Masuk');
                setFolderBaruKetik('');
                setTemplateBuat('kosong');
                setModalBaru(true);
              }}
            >
              Baru
            </Button>
          </div>
        </div>
      </div>

      {/* Konten scrollable */}
      <div className='flex-1 min-h-0 overflow-y-auto px-14px py-12px pb-28px'>
        <div className='max-w-820px mx-auto flex flex-col gap-12px'>
          {/* Kartu Memori Inti */}
          <div
            className='p-12px rd-12px cursor-pointer border border-solid transition-colors'
            style={{
              background: 'var(--color-primary-light-1)',
              borderColor: 'var(--color-primary-light-3)',
            }}
            onClick={() => void bukaMemoriInti()}
          >
            <div className='flex items-center gap-8px'>
              <span
                className='size-30px rd-8px inline-flex items-center justify-center shrink-0'
                style={{ background: 'rgb(var(--primary-6))', color: '#fff' }}
              >
                <Notebook theme='outline' size='16' fill='currentColor' />
              </span>
              <div className='flex-1 min-w-0'>
                <div className='flex items-center gap-6px'>
                  <span className='text-14px font-[600] text-t-primary'>Memori Inti</span>
                  <span
                    className='text-11px px-6px py-1px rd-999px font-[500]'
                    style={{ background: 'var(--color-fill-2)', color: 'rgb(var(--primary-6))' }}
                  >
                    Selalu diingat AI
                  </span>
                </div>
                <div className='text-12px text-t-secondary truncate mt-2px'>
                  {memoriIntiItem?.ringkas
                    ? memoriIntiItem.ringkas
                    : 'Belum diisi — ketuk untuk menulis preferensi, proyek aktif, dan aturan Bos'}
                </div>
              </div>
            </div>
          </div>

          {/* Panel Auto-Distill: Usulan Memori Baru */}
          <div className='p-12px rd-12px border border-solid border-[var(--color-border-2)] bg-fill-1 flex flex-col gap-8px'>
            <div className='flex items-center justify-between gap-8px flex-wrap'>
              <div>
                <div className='text-13px font-[600] text-t-primary'>
                  Belajar Otomatis (Usulan Memori{usulanList.length > 0 ? ` · ${usulanList.length}` : ''})
                </div>
                <div className='text-11px text-t-secondary'>
                  Menyaring fakta & keputusan penting dari obrolan terbaru untuk disetujui masuk ke Memori Inti.
                </div>
              </div>
              <Button size='mini' type='secondary' loading={menyaringUsulan} onClick={() => void jalankanSaringUsulan()}>
                Saring Sekarang
              </Button>
            </div>
            {usulanList.length > 0 && (
              <div className='flex flex-col gap-6px'>
                {usulanList.slice(0, 6).map((u) => (
                  <div
                    key={u.id}
                    className='flex items-start justify-between gap-8px px-10px py-8px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)]'
                  >
                    <div className='min-w-0 flex-1'>
                      <div className='text-12px text-t-primary leading-snug'>{u.ringkasan}</div>
                      <div className='text-10px text-t-tertiary mt-2px truncate'>Dari: {label(u.sumber)}</div>
                    </div>
                    <div className='flex items-center gap-4px shrink-0'>
                      <Button size='mini' type='primary' onClick={() => void setujuiUsulan(u.id)}>
                        Setujui
                      </Button>
                      <Button size='mini' type='text' onClick={() => void abaikanUsulan(u.id)}>
                        Abaikan
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Kolom Pencarian */}
          <div className='flex items-center gap-8px px-12px h-38px rd-10px bg-fill-2 border border-solid border-transparent focus-within:border-[var(--color-primary-6)]'>
            <Search theme='outline' size='16' fill='currentColor' className='text-t-secondary shrink-0' />
            <input
              className='flex-1 bg-transparent outline-none text-13px text-t-primary'
              placeholder='Cari judul, isi catatan, atau #tag…'
              value={cari}
              onChange={(e) => setCari(e.target.value)}
            />
            {cari && (
              <button
                type='button'
                className='p-2px bg-transparent border-none cursor-pointer text-t-tertiary hover:text-t-primary'
                onClick={() => setCari('')}
                aria-label='Bersihkan pencarian'
              >
                <CloseSmall theme='outline' size='16' fill='currentColor' />
              </button>
            )}
          </div>

          {/* Tab Kategori (disembunyikan saat sedang mencari) */}
          {hasilCari === null && (
            <div className='flex flex-col gap-8px'>
              <div className='flex items-center gap-6px overflow-x-auto pb-2px'>
                {tabList.map((item) => {
                  const aktif = !tagAktif && tab === item.key;
                  return (
                    <button
                      key={item.key}
                      type='button'
                      className='shrink-0 inline-flex items-center gap-6px px-12px h-32px rd-999px text-13px cursor-pointer border border-solid transition-colors'
                      style={{
                        background: aktif ? 'var(--color-primary-6)' : 'var(--color-fill-2)',
                        color: aktif ? '#fff' : 'var(--color-text-1)',
                        borderColor: aktif ? 'var(--color-primary-6)' : 'transparent',
                        fontWeight: aktif ? 600 : 400,
                      }}
                      onClick={() => {
                        setTagAktif(null);
                        setTab(item.key);
                      }}
                    >
                      <span>{item.label}</span>
                      <span
                        className='text-11px px-5px rd-999px'
                        style={{
                          background: aktif ? 'rgba(255,255,255,0.2)' : 'var(--color-fill-3)',
                          color: aktif ? '#fff' : 'var(--color-text-2)',
                        }}
                      >
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Baris Filter #tag Otomatis */}
              {(semuaTag.length > 0 || tagAktif) && (
                <div className='flex items-center gap-6px overflow-x-auto pb-2px'>
                  <span className='shrink-0 inline-flex items-center gap-4px text-11px text-t-tertiary mr-2px'>
                    <TagOne theme='outline' size='13' fill='currentColor' />
                    <span>Tag:</span>
                  </span>
                  {tagAktif && (
                    <button
                      type='button'
                      className='shrink-0 px-8px h-26px rd-999px text-11px cursor-pointer bg-fill-3 text-t-primary border-none'
                      onClick={() => setTagAktif(null)}
                    >
                      Semua ×
                    </button>
                  )}
                  {semuaTag.map(([tag, jumlah]) => {
                    const aktif = tagAktif === tag;
                    return (
                      <button
                        key={tag}
                        type='button'
                        className='shrink-0 inline-flex items-center gap-4px px-9px h-26px rd-999px text-11px cursor-pointer border border-solid transition-colors'
                        style={{
                          background: aktif ? 'rgba(56, 189, 248, 0.22)' : 'rgba(56, 189, 248, 0.08)',
                          borderColor: aktif ? 'rgba(56, 189, 248, 0.65)' : 'rgba(56, 189, 248, 0.2)',
                          color: aktif ? '#e0f2fe' : '#7dd3fc',
                          fontWeight: aktif ? 600 : 400,
                        }}
                        onClick={() => setTagAktif(aktif ? null : tag)}
                      >
                        <span>#{tag}</span>
                        <span className='opacity-75'>{jumlah}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {(sibuk || sedangCari) && <div className='py-8px text-12px text-t-secondary'>Memuat catatan…</div>}

          {/* Hasil Pencarian */}
          {hasilCari !== null ? (
            hasilCari.length === 0 && !sedangCari ? (
              <div className='py-24px text-center text-13px text-t-secondary'>
                Tidak ada catatan yang cocok dengan &ldquo;{cari.trim()}&rdquo;.
              </div>
            ) : (
              <div className='flex flex-col gap-8px'>
                <div className='text-12px text-t-secondary'>Ditemukan {hasilCari.length} catatan</div>
                {hasilCari.map((item) => (
                  <div
                    key={item.path}
                    className='p-12px rd-10px cursor-pointer bg-fill-1 border border-solid border-[var(--color-border-2)] hover:bg-fill-2 active:bg-fill-3 transition-colors'
                    onClick={() => void buka(item.path)}
                  >
                    <div className='flex items-center justify-between gap-8px'>
                      <div className='text-14px font-[600] text-t-primary truncate'>{item.judul}</div>
                      <span className='text-11px text-t-tertiary shrink-0'>{formatTanggal(item.diubah)}</span>
                    </div>
                    <div className='text-11px text-t-tertiary mt-2px'>{labelFolder(folderMentah(item.path))}</div>
                    {item.cuplikan && (
                      <div className='mt-6px text-12px text-t-secondary line-clamp-2 whitespace-pre-wrap leading-5'>
                        {item.cuplikan}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )
          ) : kelompokAktif.length === 0 && !sibuk ? (
            <div className='py-28px text-center text-13px text-t-secondary'>
              {tagAktif
                ? `Belum ada catatan dengan tag #${tagAktif}.`
                : tab === 'arsip'
                  ? 'Belum ada catatan di Arsip.'
                  : 'Belum ada catatan di kategori ini. Tekan tombol "+ Baru" atau "Hari Ini" untuk mulai menulis.'}
            </div>
          ) : (
            <div className='flex flex-col gap-16px'>
              {tab === 'arsip' && !tagAktif && (
                <div className='px-12px py-8px rd-8px bg-fill-2 text-12px text-t-secondary'>
                  Catatan di folder Arsip tetap aman tersimpan, tetapi tidak lagi dipakai sebagai memori otomatis AI.
                </div>
              )}
              {kelompokAktif.map(([namaFolder, isiKelompok]) => (
                <div key={namaFolder || '__root__'} className='flex flex-col gap-6px'>
                  <div className='flex items-center gap-6px px-2px'>
                    <FolderOpen theme='outline' size='14' fill='currentColor' className='text-t-secondary' />
                    <span className='text-12px font-[600] text-t-secondary uppercase tracking-wide'>
                      {labelFolder(namaFolder)}
                    </span>
                    <span className='text-11px text-t-tertiary'>({isiKelompok.length})</span>
                  </div>
                  <div className='flex flex-col gap-6px'>
                    {isiKelompok.map((f) => (
                      <div
                        key={f.path}
                        className='p-12px rd-10px cursor-pointer bg-fill-1 border border-solid border-[var(--color-border-2)] hover:bg-fill-2 active:bg-fill-3 transition-colors'
                        onClick={() => void buka(f.path)}
                      >
                        <div className='flex items-center justify-between gap-8px'>
                          <div className='text-14px font-[500] text-t-primary truncate'>{label(f.path)}</div>
                          <span className='text-11px text-t-tertiary shrink-0'>{formatTanggal(f.diubah)}</span>
                        </div>
                        {f.ringkas && <div className='mt-4px text-12px text-t-secondary truncate'>{f.ringkas}</div>}
                        {((f.tags && f.tags.length > 0) || (f.links && f.links.length > 0)) && (
                          <div className='mt-6px flex items-center gap-6px flex-wrap'>
                            {(f.tags ?? []).slice(0, 4).map((t) => (
                              <span
                                key={t}
                                className='text-10px px-6px py-1px rd-999px'
                                style={{
                                  background: 'rgba(56, 189, 248, 0.1)',
                                  color: '#7dd3fc',
                                }}
                              >
                                #{t}
                              </span>
                            ))}
                            {f.links && f.links.length > 0 && (
                              <span className='text-10px text-t-tertiary inline-flex items-center gap-3px'>
                                <LinkOne theme='outline' size='11' fill='currentColor' />
                                <span>{f.links.length} tautan</span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Modal Buat Catatan Baru (Pilih Folder + Judul + Template) */}
      <Modal
        visible={modalBaru}
        title='Buat Catatan Baru'
        okText='Buat & Tulis'
        cancelText='Batal'
        confirmLoading={membuatCatatan}
        onOk={() => void buatCatatanDariModal()}
        onCancel={() => setModalBaru(false)}
        style={{ width: 'min(480px, 94vw)' }}
        unmountOnExit
      >
        <div className='flex flex-col gap-14px'>
          <div>
            <div className='text-12px font-[500] text-t-secondary mb-6px'>Judul Catatan</div>
            <Input
              value={judulBuat}
              onChange={setJudulBuat}
              placeholder='Kosongkan untuk judul tanggal & jam otomatis…'
              maxLength={80}
              onPressEnter={() => void buatCatatanDariModal()}
              autoFocus
            />
          </div>

          <div>
            <div className='text-12px font-[500] text-t-secondary mb-6px'>Folder Tujuan</div>
            <div className='flex items-center gap-6px flex-wrap mb-8px'>
              {folderList.map((f) => {
                const aktif = !folderBaruKetik.trim() && folderBuat === f;
                return (
                  <button
                    key={f}
                    type='button'
                    className='px-10px py-5px rd-8px text-12px cursor-pointer border border-solid transition-colors'
                    style={{
                      background: aktif ? 'var(--color-primary-6)' : 'var(--color-fill-2)',
                      color: aktif ? '#fff' : 'var(--color-text-1)',
                      borderColor: aktif ? 'var(--color-primary-6)' : 'var(--color-border-2)',
                    }}
                    onClick={() => {
                      setFolderBuat(f);
                      setFolderBaruKetik('');
                    }}
                  >
                    {labelFolder(f)}
                  </button>
                );
              })}
            </div>
            <Input
              value={folderBaruKetik}
              onChange={setFolderBaruKetik}
              placeholder='Atau buat folder baru (mis. 60-Riset)…'
              maxLength={60}
            />
          </div>

          <div>
            <div className='text-12px font-[500] text-t-secondary mb-6px'>Template Cepat</div>
            <div className='grid grid-cols-2 gap-8px'>
              {CATATAN_TEMPLATES.map((tpl) => {
                const aktif = templateBuat === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type='button'
                    className='p-9px rd-10px text-left cursor-pointer border border-solid transition-colors'
                    style={{
                      background: aktif
                        ? 'rgba(var(--sorbit-accent-rgb, 139, 92, 246), 0.16)'
                        : 'var(--color-fill-2)',
                      borderColor: aktif
                        ? 'rgba(var(--sorbit-accent-rgb, 139, 92, 246), 0.55)'
                        : 'var(--color-border-2)',
                    }}
                    onClick={() => setTemplateBuat(tpl.id)}
                  >
                    <div className='text-12px font-[600] text-t-primary'>{tpl.label}</div>
                    <div className='text-11px text-t-secondary mt-2px leading-snug'>{tpl.deskripsi}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </Modal>

      <CatatanGraphModal
        visible={modalGraf}
        activePath={null}
        onClose={() => setModalGraf(false)}
        onSelectNote={(p) => void buka(p)}
      />
    </div>
  );
};

export default CatatanPage;

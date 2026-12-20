/**
 * Catatan & Memori — pengelola berkas Markdown vault Bos yang sekaligus
 * dipakai sebagai memori otomatis AI di setiap chat Sorbit.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, Input, Message, Modal } from '@arco-design/web-react';
import { ArrowLeft, CloseSmall, Editor, FolderOpen, Notebook, Plus, Search } from '@icon-park/react';
import MarkdownView from '@renderer/components/Markdown';

type Berkas = { path: string; diubah: number; ringkas?: string };
type HasilCari = { path: string; judul: string; diubah: number; cuplikan: string; skor: number };
type UsulanMemori = { id: string; ringkasan: string; sumber: string; tanggal: number; status: string };
type KategoriTab = 'catatan' | 'percakapan' | 'sistem' | 'arsip';

const MEMORI_INTI_PATH = '00-Memori-Inti.md';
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

function formatTanggal(ms: number): string {
  return new Date(ms).toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

const CatatanPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [daftar, setDaftar] = useState<Berkas[]>([]);
  const [tab, setTab] = useState<KategoriTab>('catatan');
  const [cari, setCari] = useState('');
  const [hasilCari, setHasilCari] = useState<HasilCari[] | null>(null);
  const [sedangCari, setSedangCari] = useState(false);

  const [dipilih, setDipilih] = useState<string | null>(null);
  const [isi, setIsi] = useState('');
  const [isiAsli, setIsiAsli] = useState('');
  const [ubah, setUbah] = useState(false);
  const [sibuk, setSibuk] = useState(false);

  const [modalJudul, setModalJudul] = useState(false);
  const [judulBaru, setJudulBaru] = useState('');
  const [menyimpanJudul, setMenyimpanJudul] = useState(false);

  const [usulanList, setUsulanList] = useState<UsulanMemori[]>([]);
  const [menyaringUsulan, setMenyaringUsulan] = useState(false);

  const muatDaftar = useCallback(async () => {
    try {
      const r = await fetch('/catatan-api/daftar', { cache: 'no-store' });
      if (!r.ok) {
        Message.error('Daftar catatan gagal dibaca.');
        return;
      }
      setDaftar((await r.json()) as Berkas[]);
    } catch {
      Message.error('Tidak bisa terhubung ke layanan catatan.');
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
      try {
        const r = await fetch('/catatan-api/isi?path=' + encodeURIComponent(jalur), { cache: 'no-store' });
        const teks = r.ok ? ((await r.json()) as { isi: string }).isi : '# Gagal membuka catatan';
        setIsi(teks);
        setIsiAsli(teks);
        setDipilih(jalur);
        setUbah(modeUbah);
        setSearchParams({ path: jalur }, { replace: true });
      } finally {
        setSibuk(false);
      }
    },
    [setSearchParams]
  );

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
      setIsiAsli(isi);
      setUbah(false);
      Message.success('Catatan tersimpan.');
      void muatDaftar();
    } finally {
      setSibuk(false);
    }
  }, [dipilih, isi, muatDaftar]);

  const catatanBaru = useCallback(async () => {
    const waktu = stempelWaktuLokal();
    const jalurAwal = `00-Masuk/${waktu} catatan baru.md`;
    const r = await fetch('/catatan-api/simpan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: jalurAwal, isi: `# Catatan ${waktu}\n\n`, buatBaru: true }),
    });
    if (!r.ok) {
      Message.error('Gagal membuat catatan baru.');
      return;
    }
    const data = (await r.json()) as { path?: string };
    const jalurFinal = data.path || jalurAwal;
    await muatDaftar();
    void buka(jalurFinal, true);
  }, [buka, muatDaftar]);

  const bukaMemoriInti = useCallback(async () => {
    setSibuk(true);
    try {
      const cek = await fetch('/catatan-api/isi?path=' + encodeURIComponent(MEMORI_INTI_PATH), { cache: 'no-store' });
      if (cek.ok) {
        const teks = ((await cek.json()) as { isi: string }).isi;
        setIsi(teks);
        setIsiAsli(teks);
        setDipilih(MEMORI_INTI_PATH);
        setUbah(false);
        setSearchParams({ path: MEMORI_INTI_PATH }, { replace: true });
        return;
      }
      const buat = await fetch('/catatan-api/simpan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: MEMORI_INTI_PATH, isi: TEMPLATE_MEMORI_INTI, buatBaru: true }),
      });
      if (buat.ok) {
        await muatDaftar();
        setIsi(TEMPLATE_MEMORI_INTI);
        setIsiAsli(TEMPLATE_MEMORI_INTI);
        setDipilih(MEMORI_INTI_PATH);
        setUbah(true);
        setSearchParams({ path: MEMORI_INTI_PATH }, { replace: true });
      } else {
        Message.error('Gagal menyiapkan Memori Inti.');
      }
    } finally {
      setSibuk(false);
    }
  }, [muatDaftar, setSearchParams]);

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
    } finally {
      setMenyimpanJudul(false);
    }
  }, [dipilih, judulBaru, muatDaftar, setSearchParams]);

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
    } finally {
      setSibuk(false);
    }
  }, [dipilih, muatDaftar, setSearchParams]);

  const memoriIntiItem = useMemo(() => daftar.find((f) => f.path === MEMORI_INTI_PATH) ?? null, [daftar]);

  const daftarTanpaInti = useMemo(() => daftar.filter((f) => f.path !== MEMORI_INTI_PATH), [daftar]);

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
      if (kategoriDariPath(f.path) !== tab) continue;
      const k = folderMentah(f.path);
      peta.set(k, [...(peta.get(k) ?? []), f]);
    }
    return [...peta.entries()].toSorted(([a], [b]) => a.localeCompare(b));
  }, [daftarTanpaInti, tab]);

  // ===== TAMPILAN RINCI / EDITOR =====
  if (dipilih) {
    const adalahInti = dipilih === MEMORI_INTI_PATH;
    const sudahArsip = dipilih.startsWith('99-Arsip/');
    return (
      <div className='flex flex-col h-full min-h-0 bg-1'>
        <div className='shrink-0 border-b border-solid border-[var(--color-border-2)] px-12px py-10px'>
          <div className='max-w-820px mx-auto flex items-center gap-8px'>
            <button
              type='button'
              className='size-34px flex items-center justify-center cursor-pointer rd-8px bg-transparent border-none text-t-primary hover:bg-fill-3'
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
              </div>
            </div>
            {ubah ? (
              <div className='flex items-center gap-6px shrink-0'>
                <Button
                  size='small'
                  type='secondary'
                  onClick={() => {
                    setIsi(isiAsli);
                    setUbah(false);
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
                {!adalahInti && (
                  <Button
                    size='small'
                    type='secondary'
                    onClick={() => {
                      setJudulBaru(label(dipilih));
                      setModalJudul(true);
                    }}
                  >
                    Judul
                  </Button>
                )}
                {!adalahInti && !sudahArsip && (
                  <Button size='small' type='secondary' onClick={arsipkan}>
                    Arsip
                  </Button>
                )}
                {sudahArsip && (
                  <Button size='small' type='secondary' loading={sibuk} onClick={() => void pulihkanDariArsip()}>
                    Pulihkan
                  </Button>
                )}
                <Button
                  size='small'
                  type='primary'
                  icon={<Editor theme='outline' size='14' fill='currentColor' />}
                  onClick={() => setUbah(true)}
                >
                  Ubah
                </Button>
              </div>
            )}
          </div>
        </div>

        {ubah ? (
          <div className='flex-1 min-h-0 max-w-820px w-full mx-auto flex flex-col p-14px'>
            <textarea
              className='flex-1 min-h-0 w-full p-14px rd-10px bg-fill-1 border border-solid border-[var(--color-border-2)] text-14px leading-7 text-t-primary outline-none resize-none font-mono'
              value={isi}
              onChange={(e) => setIsi(e.target.value)}
              spellCheck={false}
            />
          </div>
        ) : (
          <div className='flex-1 min-h-0 overflow-y-auto px-16px py-16px'>
            <div className='max-w-760px mx-auto text-14px leading-7'>
              <MarkdownView>{isi}</MarkdownView>
            </div>
          </div>
        )}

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
        <div className='max-w-820px mx-auto flex items-center gap-10px'>
          <div className='flex-1 min-w-0'>
            <div className='text-16px font-[600] text-t-primary leading-tight'>Catatan & Memori</div>
            <div className='text-12px text-t-secondary mt-2px'>Otomatis dibaca AI saat relevan di setiap chat</div>
          </div>
          <Button
            type='primary'
            size='small'
            icon={<Plus theme='outline' size='14' fill='currentColor' />}
            onClick={() => void catatanBaru()}
          >
            Baru
          </Button>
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
              placeholder='Cari judul atau isi catatan…'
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
            <div className='flex items-center gap-6px overflow-x-auto pb-2px'>
              {tabList.map((item) => {
                const aktif = tab === item.key;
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
                    onClick={() => setTab(item.key)}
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
              {tab === 'arsip'
                ? 'Belum ada catatan di Arsip.'
                : 'Belum ada catatan di kategori ini. Tekan tombol "+ Baru" untuk membuat catatan.'}
            </div>
          ) : (
            <div className='flex flex-col gap-16px'>
              {tab === 'arsip' && (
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
                        {f.ringkas && (
                          <div className='mt-4px text-12px text-t-secondary truncate'>{f.ringkas}</div>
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
    </div>
  );
};

export default CatatanPage;

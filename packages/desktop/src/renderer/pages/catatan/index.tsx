/**
 * Catatan — daftar dan pembaca berkas .md dari vault catatan Bos.
 * Berkasnya sama dengan yang dibaca Obsidian; halaman ini hanya menampilkannya
 * dengan rapi di layar kecil.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Editor, Plus, Search } from '@icon-park/react';
import MarkdownView from '@renderer/components/Markdown';

type Berkas = { path: string; diubah: number };

const label = (jalur: string): string => jalur.replace(/\.md$/, '').split('/').pop() || jalur;
const folder = (jalur: string): string => (jalur.includes('/') ? jalur.slice(0, jalur.lastIndexOf('/')) : '');

const CatatanPage: React.FC = () => {
  const [daftar, setDaftar] = useState<Berkas[]>([]);
  const [cari, setCari] = useState('');
  const [dipilih, setDipilih] = useState<string | null>(null);
  const [isi, setIsi] = useState('');
  const [ubah, setUbah] = useState(false);
  const [sibuk, setSibuk] = useState(false);
  const [pesan, setPesan] = useState('');

  const muatDaftar = useCallback(async () => {
    const r = await fetch('/catatan-api/daftar');
    if (!r.ok) {
      setPesan('Daftar catatan gagal dibaca.');
      return;
    }
    setDaftar((await r.json()) as Berkas[]);
  }, []);

  useEffect(() => {
    void muatDaftar();
  }, [muatDaftar]);

  const buka = useCallback(async (jalur: string) => {
    setSibuk(true);
    setPesan('');
    try {
      const r = await fetch('/catatan-api/isi?path=' + encodeURIComponent(jalur));
      setIsi(r.ok ? ((await r.json()) as { isi: string }).isi : '# Gagal membuka catatan');
      setDipilih(jalur);
      setUbah(false);
    } finally {
      setSibuk(false);
    }
  }, []);

  const simpan = useCallback(async () => {
    if (!dipilih) return;
    setSibuk(true);
    try {
      const r = await fetch('/catatan-api/simpan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: dipilih, isi }),
      });
      setPesan(r.ok ? 'Tersimpan.' : 'Gagal menyimpan.');
      if (r.ok) {
        setUbah(false);
        void muatDaftar();
      }
    } finally {
      setSibuk(false);
    }
  }, [dipilih, isi, muatDaftar]);

  const catatanBaru = useCallback(async () => {
    const tanggal = new Date().toISOString().slice(0, 10);
    const jalur = `00-Masuk/${tanggal} catatan baru.md`;
    await fetch('/catatan-api/simpan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: jalur, isi: `# Catatan ${tanggal}\n\n` }),
    });
    await muatDaftar();
    void buka(jalur);
  }, [buka, muatDaftar]);

  const tersaring = useMemo(() => {
    const k = cari.trim().toLowerCase();
    return k ? daftar.filter((f) => f.path.toLowerCase().includes(k)) : daftar;
  }, [cari, daftar]);

  // Tampilan rinci: satu catatan penuh layar.
  if (dipilih) {
    return (
      <div className='flex flex-col h-full min-h-0 bg-1'>
        <div className='shrink-0 flex items-center gap-8px px-8px py-6px border-b border-solid border-[var(--color-border-2)]'>
          <div className='size-32px flex items-center justify-center cursor-pointer rd-8px hover:bg-fill-3' onClick={() => setDipilih(null)}>
            <ArrowLeft theme='outline' size='18' fill='currentColor' />
          </div>
          <div className='flex-1 min-w-0 text-14px font-[500] truncate' title={dipilih}>
            {label(dipilih)}
          </div>
          <div
            className='flex items-center gap-4px px-10px h-30px rd-8px cursor-pointer text-13px bg-fill-2 hover:bg-fill-3'
            onClick={() => (ubah ? void simpan() : setUbah(true))}
          >
            <Editor theme='outline' size='15' fill='currentColor' />
            {ubah ? 'Simpan' : 'Ubah'}
          </div>
        </div>
        {pesan && <div className='shrink-0 px-12px py-4px text-12px text-t-secondary'>{pesan}</div>}
        {ubah ? (
          <textarea
            className='flex-1 min-h-0 w-full p-12px bg-transparent text-14px leading-6 outline-none resize-none font-mono'
            value={isi}
            onChange={(e) => setIsi(e.target.value)}
            spellCheck={false}
          />
        ) : (
          <div className='flex-1 min-h-0 overflow-y-auto px-14px py-10px text-14px leading-6'>
            <MarkdownView>{isi}</MarkdownView>
          </div>
        )}
      </div>
    );
  }

  // Tampilan daftar.
  const kelompok = new Map<string, Berkas[]>();
  for (const f of tersaring) {
    const k = folder(f.path) || 'Akar';
    kelompok.set(k, [...(kelompok.get(k) ?? []), f]);
  }

  return (
    <div className='flex flex-col h-full min-h-0 bg-1'>
      <div className='shrink-0 flex items-center gap-8px px-12px py-8px border-b border-solid border-[var(--color-border-2)]'>
        <div className='text-15px font-[600]'>Catatan</div>
        <div className='flex-1' />
        <div
          className='flex items-center gap-4px px-10px h-30px rd-8px cursor-pointer text-13px bg-fill-2 hover:bg-fill-3'
          onClick={() => void catatanBaru()}
        >
          <Plus theme='outline' size='15' fill='currentColor' />
          Baru
        </div>
      </div>

      <div className='shrink-0 px-12px py-8px'>
        <div className='flex items-center gap-6px px-10px h-34px rd-8px bg-fill-2'>
          <Search theme='outline' size='15' fill='currentColor' />
          <input
            className='flex-1 bg-transparent outline-none text-13px'
            placeholder='Cari catatan'
            value={cari}
            onChange={(e) => setCari(e.target.value)}
          />
        </div>
      </div>

      <div className='flex-1 min-h-0 overflow-y-auto pb-20px'>
        {sibuk && <div className='px-14px py-6px text-12px text-t-secondary'>Memuat…</div>}
        {!sibuk && tersaring.length === 0 && <div className='px-14px py-10px text-13px text-t-secondary'>Belum ada catatan.</div>}
        {[...kelompok.entries()].map(([nama, isiKelompok]) => (
          <div key={nama} className='mb-6px'>
            <div className='px-14px py-4px text-12px font-[500] text-t-secondary'>{nama}</div>
            {isiKelompok.map((f) => (
              <div
                key={f.path}
                className='mx-8px px-10px py-9px rd-8px cursor-pointer text-14px hover:bg-fill-3 active:bg-fill-4'
                onClick={() => void buka(f.path)}
              >
                <div className='truncate'>{label(f.path)}</div>
                <div className='text-11px text-t-tertiary'>
                  {new Date(f.diubah).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
};

export default CatatanPage;
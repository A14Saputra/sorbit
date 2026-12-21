/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Input, Spin, Tag } from '@arco-design/web-react';
import { DownloadFour, FolderOpen, PreviewOpen, Refresh, Search } from '@icon-park/react';
import React, { useCallback, useEffect, useState } from 'react';

type KategoriBerkas = 'semua' | 'dokumen' | 'gambar' | 'arsip' | 'catatan' | 'media';

type ItemBerkas = {
  path: string;
  nama: string;
  ekstensi: string;
  kategori: Exclude<KategoriBerkas, 'semua'>;
  sumber: string;
  relatif: string;
  ukuran: number;
  diubah: number;
  dapatPratinjau: boolean;
};

function formatUkuran(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTanggal(ms: number): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

const KATEGORI_LIST: Array<{ key: KategoriBerkas; label: string }> = [
  { key: 'semua', label: 'Semua' },
  { key: 'dokumen', label: 'Dokumen' },
  { key: 'gambar', label: 'Gambar' },
  { key: 'catatan', label: 'Catatan' },
  { key: 'arsip', label: 'Arsip' },
  { key: 'media', label: 'Media' },
];

const BerkasPage: React.FC = () => {
  const [berkas, setBerkas] = useState<ItemBerkas[]>([]);
  const [loading, setLoading] = useState(true);
  const [galat, setGalat] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kategori, setKategori] = useState<KategoriBerkas>('semua');

  const muatDaftar = useCallback(async (q: string, kat: KategoriBerkas) => {
    setLoading(true);
    setGalat(null);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (kat !== 'semua') params.set('kategori', kat);
      const res = await fetch(`/berkas-api/daftar?${params.toString()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { berkas?: ItemBerkas[] };
      setBerkas(Array.isArray(json.berkas) ? json.berkas : []);
    } catch {
      setGalat('Belum bisa memuat Galeri Berkas. Pastikan server Sorbit sudah memuat pembaruan terbaru.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void muatDaftar(query, kategori);
    }, 140);
    return () => window.clearTimeout(timer);
  }, [kategori, muatDaftar, query]);

  return (
    <div className='h-full w-full overflow-y-auto px-14px md:px-28px pt-16px md:pt-24px pb-28px box-border'>
      <div className='max-w-920px mx-auto flex flex-col gap-14px'>
        {/* Header */}
        <div className='flex flex-wrap items-center justify-between gap-10px'>
          <div className='flex items-center gap-10px min-w-0'>
            <div
              className='size-34px rd-10px flex items-center justify-center shrink-0'
              style={{ background: 'var(--sorbit-accent-bg, rgba(139, 92, 246, 0.16))' }}
            >
              <FolderOpen theme='outline' size='18' fill='var(--sorbit-accent-text, rgb(var(--primary-6)))' />
            </div>
            <div className='min-w-0'>
              <h1 className='m-0 text-18px md:text-20px font-600 text-t-primary leading-tight'>
                Galeri Berkas & Hasil Kerja
              </h1>
              <p className='m-0 mt-2px text-12px text-t-secondary'>
                Cari, pratinjau, dan unduh semua dokumen, gambar, dan laporan hasil kerja agen.
              </p>
            </div>
          </div>
          <Button
            size='small'
            type='secondary'
            loading={loading}
            icon={<Refresh theme='outline' size='14' />}
            onClick={() => void muatDaftar(query, kategori)}
          >
            Segarkan
          </Button>
        </div>

        {/* Pencarian & filter kategori */}
        <div className='flex flex-col gap-8px'>
          <Input
            prefix={<Search theme='outline' size='15' fill='currentColor' />}
            placeholder='Cari nama file, proyek, atau catatan...'
            value={query}
            onChange={(val) => setQuery(val)}
            allowClear
          />
          <div className='flex items-center gap-6px overflow-x-auto pb-2px' style={{ WebkitOverflowScrolling: 'touch' }}>
            {KATEGORI_LIST.map((k) => (
              <Button
                key={k.key}
                size='small'
                className='shrink-0'
                type={kategori === k.key ? 'primary' : 'secondary'}
                onClick={() => setKategori(k.key)}
              >
                {k.label}
              </Button>
            ))}
          </div>
        </div>

        {/* Daftar berkas */}
        {loading && berkas.length === 0 ? (
          <div className='py-40px flex items-center justify-center'>
            <Spin tip='Memindai berkas hasil kerja...' />
          </div>
        ) : galat && berkas.length === 0 ? (
          <div
            className='p-14px rd-12px text-13px text-t-secondary'
            style={{ background: 'var(--color-fill-2)', border: '1px solid var(--color-border-2)' }}
          >
            {galat}
          </div>
        ) : berkas.length === 0 ? (
          <div
            className='p-20px rd-12px text-center text-13px text-t-secondary'
            style={{ background: 'var(--color-fill-2)', border: '1px dashed var(--color-border-2)' }}
          >
            Tidak ada berkas yang cocok.
          </div>
        ) : (
          <div className='grid grid-cols-1 md:grid-cols-2 gap-10px'>
            {berkas.map((item) => (
              <div
                key={item.path}
                className='p-12px rd-12px flex flex-col justify-between gap-10px min-w-0 box-border'
                style={{ background: 'var(--color-fill-2)', border: '1px solid var(--color-border-2)' }}
              >
                <div className='min-w-0'>
                  <div className='flex items-start justify-between gap-8px'>
                    <div className='text-14px font-600 text-t-primary break-all leading-snug'>{item.nama}</div>
                    <Tag size='small' color='arcoblue' className='shrink-0'>
                      {item.ekstensi.replace(/^\./, '').toUpperCase()}
                    </Tag>
                  </div>
                  <div className='mt-4px text-11px text-t-secondary truncate'>
                    {item.sumber} / {item.relatif}
                  </div>
                  <div className='mt-4px text-11px text-t-tertiary'>
                    {formatUkuran(item.ukuran)} · {formatTanggal(item.diubah)}
                  </div>
                </div>
                <div className='flex items-center gap-6px'>
                  <Button
                    size='mini'
                    type='primary'
                    icon={<DownloadFour theme='outline' size='13' />}
                    onClick={() =>
                      window.open(`/berkas-api/unduh?path=${encodeURIComponent(item.path)}`, '_blank', 'noopener,noreferrer')
                    }
                  >
                    Unduh
                  </Button>
                  {item.dapatPratinjau && (
                    <Button
                      size='mini'
                      type='secondary'
                      icon={<PreviewOpen theme='outline' size='13' />}
                      onClick={() =>
                        window.open(
                          `/berkas-api/unduh?path=${encodeURIComponent(item.path)}&inline=1`,
                          '_blank',
                          'noopener,noreferrer'
                        )
                      }
                    >
                      Lihat
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default BerkasPage;

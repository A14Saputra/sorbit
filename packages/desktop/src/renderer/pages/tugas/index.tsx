/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Checkbox, Input, Message, Select, Spin, Tag } from '@arco-design/web-react';
import { CheckOne, Delete, Plus, Refresh } from '@icon-park/react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';

type PrioritasTugas = 'tinggi' | 'sedang' | 'rendah';

type ItemTugas = {
  id: string;
  judul: string;
  kategori: string;
  prioritas: PrioritasTugas;
  tenggat?: string;
  selesai: boolean;
  dibuatPada: string;
  diperbaruiPada: string;
};

const renderPrioritasTag = (prioritas: PrioritasTugas) => {
  if (prioritas === 'tinggi') return <Tag color='red' size='small'>Tinggi</Tag>;
  if (prioritas === 'rendah') return <Tag color='gray' size='small'>Rendah</Tag>;
  return <Tag color='arcoblue' size='small'>Sedang</Tag>;
};

const TugasPage: React.FC = () => {
  const [tugas, setTugas] = useState<ItemTugas[]>([]);
  const [loading, setLoading] = useState(true);
  const [galat, setGalat] = useState<string | null>(null);
  const [judulBaru, setJudulBaru] = useState('');
  const [kategoriBaru, setKategoriBaru] = useState('Harian');
  const [prioritasBaru, setPrioritasBaru] = useState<PrioritasTugas>('sedang');
  const [tenggatBaru, setTenggatBaru] = useState('');
  const [menambah, setMenambah] = useState(false);
  const [tab, setTab] = useState<'aktif' | 'selesai'>('aktif');

  const muatDaftar = useCallback(async () => {
    setLoading(true);
    setGalat(null);
    try {
      const r = await fetch('/tugas-api/daftar', { cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as { tugas?: ItemTugas[] };
      setTugas(Array.isArray(d.tugas) ? d.tugas : []);
    } catch {
      setGalat('Belum bisa memuat Papan Tugas. Pastikan server Sorbit sudah memuat pembaruan terbaru.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void muatDaftar();
  }, [muatDaftar]);

  const tambahTugas = async () => {
    const bersih = judulBaru.trim();
    if (!bersih || menambah) return;
    setMenambah(true);
    try {
      const r = await fetch('/tugas-api/tambah', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          judul: bersih,
          kategori: kategoriBaru,
          prioritas: prioritasBaru,
          tenggat: tenggatBaru.trim() || undefined,
        }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as { tugas?: ItemTugas[] };
      if (Array.isArray(d.tugas)) setTugas(d.tugas);
      setJudulBaru('');
      setTenggatBaru('');
      setTab('aktif');
      Message.success('Tugas ditambahkan & tersinkron ke memori AI');
    } catch {
      Message.error('Gagal menambah tugas.');
    } finally {
      setMenambah(false);
    }
  };

  const ubahStatus = async (item: ItemTugas, selesai: boolean) => {
    setTugas((prev) => prev.map((t) => (t.id === item.id ? { ...t, selesai } : t)));
    try {
      const r = await fetch('/tugas-api/ubah', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: item.id, selesai }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as { tugas?: ItemTugas[] };
      if (Array.isArray(d.tugas)) setTugas(d.tugas);
    } catch {
      Message.error('Gagal memperbarui status tugas.');
      void muatDaftar();
    }
  };

  const hapusTugas = async (item: ItemTugas) => {
    setTugas((prev) => prev.filter((t) => t.id !== item.id));
    try {
      const r = await fetch('/tugas-api/hapus', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: item.id }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      Message.success('Tugas dihapus');
    } catch {
      Message.error('Gagal menghapus tugas.');
      void muatDaftar();
    }
  };

  const daftarAktif = useMemo(() => tugas.filter((t) => !t.selesai), [tugas]);
  const daftarSelesai = useMemo(() => tugas.filter((t) => t.selesai), [tugas]);
  const daftarTampil = tab === 'aktif' ? daftarAktif : daftarSelesai;

  return (
    <div className='h-full w-full overflow-y-auto px-14px md:px-28px pt-16px md:pt-24px pb-28px box-border'>
      <div className='max-w-820px mx-auto flex flex-col gap-16px'>
        {/* Header */}
        <div className='flex flex-wrap items-center justify-between gap-10px'>
          <div className='flex items-center gap-10px min-w-0'>
            <div
              className='size-34px rd-10px flex items-center justify-center shrink-0'
              style={{ background: 'var(--sorbit-accent-bg, rgba(139, 92, 246, 0.16))' }}
            >
              <CheckOne theme='outline' size='18' fill='var(--sorbit-accent-text, rgb(var(--primary-6)))' />
            </div>
            <div className='min-w-0'>
              <h1 className='m-0 text-18px md:text-20px font-600 text-t-primary leading-tight'>
                Papan Tugas & Fokus Harian
              </h1>
              <p className='m-0 mt-2px text-12px text-t-secondary'>
                Tersimpan di vault catatan — Bos dan agen AI sama-sama bisa memantau prioritas harian.
              </p>
            </div>
          </div>
          <Button
            size='small'
            type='secondary'
            loading={loading}
            icon={<Refresh theme='outline' size='14' />}
            onClick={() => void muatDaftar()}
          >
            Segarkan
          </Button>
        </div>

        {/* Form tambah tugas cepat */}
        <div
          className='p-12px rd-12px flex flex-col gap-10px'
          style={{ background: 'var(--color-fill-2)', border: '1px solid var(--color-border-2)' }}
        >
          <Input
            placeholder='Tulis tugas baru (mis. Kirim revisi klien, cek hasil pindai pagi)...'
            value={judulBaru}
            onChange={(val) => setJudulBaru(val)}
            onPressEnter={() => void tambahTugas()}
            size='large'
          />
          <div className='flex flex-wrap items-center gap-8px'>
            <Select
              size='small'
              value={kategoriBaru}
              onChange={(v) => setKategoriBaru(String(v))}
              style={{ flex: '1 1 115px', minWidth: 110 }}
            >
              <Select.Option value='Harian'>Harian</Select.Option>
              <Select.Option value='Freelance'>Freelance</Select.Option>
              <Select.Option value='Sorbit'>Sorbit</Select.Option>
              <Select.Option value='Pribadi'>Pribadi</Select.Option>
            </Select>
            <Select
              size='small'
              value={prioritasBaru}
              onChange={(v) => setPrioritasBaru(v as PrioritasTugas)}
              style={{ flex: '1 1 125px', minWidth: 115 }}
            >
              <Select.Option value='tinggi'>Prioritas Tinggi</Select.Option>
              <Select.Option value='sedang'>Sedang</Select.Option>
              <Select.Option value='rendah'>Rendah</Select.Option>
            </Select>
            <Input
              size='small'
              placeholder='Tenggat (opsional, mis. Besok 12:00)'
              value={tenggatBaru}
              onChange={(v) => setTenggatBaru(v)}
              style={{ flex: '2 1 150px', minWidth: 140 }}
            />
            <Button
              type='primary'
              size='small'
              loading={menambah}
              disabled={!judulBaru.trim()}
              icon={<Plus theme='outline' size='14' />}
              onClick={() => void tambahTugas()}
            >
              Tambah
            </Button>
          </div>
        </div>

        {/* Tab filter */}
        <div className='flex items-center gap-8px'>
          <Button size='small' type={tab === 'aktif' ? 'primary' : 'secondary'} onClick={() => setTab('aktif')}>
            Aktif ({daftarAktif.length})
          </Button>
          <Button size='small' type={tab === 'selesai' ? 'primary' : 'secondary'} onClick={() => setTab('selesai')}>
            Selesai ({daftarSelesai.length})
          </Button>
        </div>

        {/* Daftar tugas */}
        {loading && tugas.length === 0 ? (
          <div className='py-40px flex items-center justify-center'>
            <Spin tip='Memuat papan tugas...' />
          </div>
        ) : galat && tugas.length === 0 ? (
          <div
            className='p-14px rd-12px text-13px text-t-secondary'
            style={{ background: 'var(--color-fill-2)', border: '1px solid var(--color-border-2)' }}
          >
            {galat}
          </div>
        ) : daftarTampil.length === 0 ? (
          <div
            className='p-20px rd-12px text-center text-13px text-t-secondary'
            style={{ background: 'var(--color-fill-2)', border: '1px dashed var(--color-border-2)' }}
          >
            {tab === 'aktif' ? 'Semua tugas selesai! Tambah tugas baru di atas bila ada target hari ini.' : 'Belum ada tugas selesai.'}
          </div>
        ) : (
          <div className='flex flex-col gap-8px'>
            {daftarTampil.map((item) => (
              <div
                key={item.id}
                className='p-12px rd-10px flex items-start gap-10px'
                style={{ background: 'var(--color-fill-2)', border: '1px solid var(--color-border-2)' }}
              >
                <div className='pt-2px'>
                  <Checkbox checked={item.selesai} onChange={(checked) => void ubahStatus(item, checked)} />
                </div>
                <div className='flex-1 min-w-0'>
                  <div
                    className='text-14px font-500 leading-snug break-words'
                    style={{
                      color: item.selesai ? 'var(--text-secondary)' : 'var(--text-primary)',
                      textDecoration: item.selesai ? 'line-through' : 'none',
                    }}
                  >
                    {item.judul}
                  </div>
                  <div className='mt-6px flex flex-wrap items-center gap-6px text-11px text-t-secondary'>
                    <Tag size='small'>{item.kategori}</Tag>
                    {renderPrioritasTag(item.prioritas)}
                    {item.tenggat && <span>Tenggat: {item.tenggat}</span>}
                  </div>
                </div>
                <Button
                  type='text'
                  size='mini'
                  status='danger'
                  aria-label={`Hapus ${item.judul}`}
                  icon={<Delete theme='outline' size='14' />}
                  onClick={() => void hapusTugas(item)}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default TugasPage;

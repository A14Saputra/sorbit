/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Message, Spin, Tag } from '@arco-design/web-react';
import { Lightning, PlayOne, Refresh, Right } from '@icon-park/react';
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

type OtomatisasiId =
  | 'pindai-freelance'
  | 'auto-distill'
  | 'cek-proyek'
  | 'briefing-pagi'
  | 'watchdog'
  | 'status-vps';

type PlaybookDef = {
  id: string;
  nama: string;
  deskripsi: string;
  langkah: Array<{ id: OtomatisasiId; label: string }>;
};

const PLAYBOOKS: PlaybookDef[] = [
  {
    id: 'rutinitas-pagi',
    nama: 'Rutinitas Pagi',
    deskripsi: 'Pindai proyek freelance, cek balasan bid klien, lalu buat Briefing Pagi & kirim notifikasi.',
    langkah: [
      { id: 'pindai-freelance', label: 'Pindai Freelance' },
      { id: 'cek-proyek', label: 'Cek Bid Klien' },
      { id: 'briefing-pagi', label: 'Briefing Pagi' },
    ],
  },
  {
    id: 'rapikan-malam',
    nama: 'Rapikan Malam',
    deskripsi: 'Saring fakta baru ke usulan Memori Inti lalu segarkan laporan kesehatan VPS.',
    langkah: [
      { id: 'auto-distill', label: 'Saring Memori' },
      { id: 'status-vps', label: 'Status VPS' },
    ],
  },
];

type ItemOtomatisasi = {
  id: OtomatisasiId;
  nama: string;
  deskripsi: string;
  jadwal: string;
  tersedia: boolean;
  status: 'siap' | 'perlu-tinjau' | 'belum-pernah';
  terakhirJalan: string | null;
  ringkasan: string;
  tautan?: string;
};

type StatusLayanan = {
  nama: string;
  unit: string;
  aktif: boolean;
  status: string;
};

type DaftarPayload = {
  ok: true;
  waktuDiambil: number;
  otomatisasi: ItemOtomatisasi[];
  layanan: StatusLayanan[];
};

type HasilJalankan = {
  ok: boolean;
  id: OtomatisasiId;
  durasiMs: number;
  keluaran: string;
  galat?: string;
};

const renderStatusTag = (status: ItemOtomatisasi['status']) => {
  if (status === 'perlu-tinjau') return <Tag color='arcoblue' size='small'>Perlu ditinjau</Tag>;
  if (status === 'siap') return <Tag color='green' size='small'>Aktif</Tag>;
  return <Tag color='gray' size='small'>Belum jalan</Tag>;
};

const OtomatisasiPage: React.FC = () => {
  const navigate = useNavigate();
  const [data, setData] = useState<DaftarPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [galatMuat, setGalatMuat] = useState<string | null>(null);
  const [sedangJalan, setSedangJalan] = useState<Record<string, boolean>>({});
  const [hasilTerakhir, setHasilTerakhir] = useState<Record<string, HasilJalankan>>({});
  const [playbookAktif, setPlaybookAktif] = useState<string | null>(null);
  const [progresPlaybook, setProgresPlaybook] = useState<Record<string, 'menunggu' | 'berjalan' | 'selesai' | 'gagal'>>({});

  const muatDaftar = useCallback(async () => {
    setLoading(true);
    setGalatMuat(null);
    try {
      const res = await fetch('/otomatisasi-api/daftar', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as DaftarPayload;
      setData(json);
    } catch {
      setGalatMuat('Belum bisa memuat status otomatisasi. Pastikan server Sorbit sudah memuat pembaruan terbaru.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void muatDaftar();
  }, [muatDaftar]);

  const jalankanSekarang = async (item: ItemOtomatisasi) => {
    if (sedangJalan[item.id]) return;
    setSedangJalan((prev) => ({ ...prev, [item.id]: true }));
    try {
      const res = await fetch('/otomatisasi-api/jalankan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: item.id }),
      });
      const json = (await res.json()) as HasilJalankan & { error?: string };
      if (!res.ok || !json.ok) {
        const pesan = json.galat || json.error || `Gagal menjalankan ${item.nama}`;
        setHasilTerakhir((prev) => ({
          ...prev,
          [item.id]: {
            ok: false,
            id: item.id,
            durasiMs: json.durasiMs ?? 0,
            keluaran: json.keluaran ?? '',
            galat: pesan,
          },
        }));
        Message.error(pesan);
      } else {
        setHasilTerakhir((prev) => ({ ...prev, [item.id]: json }));
        Message.success(`${item.nama} selesai (${(json.durasiMs / 1000).toFixed(1)} dtk)`);
        void muatDaftar();
      }
    } catch {
      Message.error(`Gagal menghubungi server untuk ${item.nama}`);
    } finally {
      setSedangJalan((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const jalankanPlaybook = async (pb: PlaybookDef) => {
    if (playbookAktif) return;
    setPlaybookAktif(pb.id);
    const awal: Record<string, 'menunggu' | 'berjalan' | 'selesai' | 'gagal'> = {};
    for (const step of pb.langkah) awal[`${pb.id}:${step.id}`] = 'menunggu';
    setProgresPlaybook(awal);

    let semuaSukses = true;
    const jalankanLangkah = async (idx: number): Promise<void> => {
      if (idx >= pb.langkah.length) return;
      const step = pb.langkah[idx];
      const key = `${pb.id}:${step.id}`;
      setProgresPlaybook((prev) => ({ ...prev, [key]: 'berjalan' }));
      try {
        const res = await fetch('/otomatisasi-api/jalankan', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: step.id }),
        });
        const json = (await res.json()) as HasilJalankan & { error?: string };
        const ok = Boolean(res.ok && json.ok);
        setProgresPlaybook((prev) => ({ ...prev, [key]: ok ? 'selesai' : 'gagal' }));
        setHasilTerakhir((prev) => ({
          ...prev,
          [step.id]: {
            ok,
            id: step.id,
            durasiMs: json.durasiMs ?? 0,
            keluaran: json.keluaran ?? '',
            ...(ok ? {} : { galat: json.galat || json.error || 'Gagal menjalankan langkah' }),
          },
        }));
        if (!ok) semuaSukses = false;
      } catch {
        setProgresPlaybook((prev) => ({ ...prev, [key]: 'gagal' }));
        semuaSukses = false;
      }
      await jalankanLangkah(idx + 1);
    };

    await jalankanLangkah(0);

    setPlaybookAktif(null);
    if (semuaSukses) {
      Message.success(`Alur kerja "${pb.nama}" selesai!`);
    } else {
      Message.warning(`Alur kerja "${pb.nama}" selesai dengan beberapa langkah gagal.`);
    }
    void muatDaftar();
  };

  return (
    <div className='h-full w-full overflow-y-auto px-14px md:px-28px pt-16px md:pt-24px pb-28px box-border'>
      <div className='max-w-920px mx-auto flex flex-col gap-16px'>
        {/* Header */}
        <div className='flex flex-wrap items-center justify-between gap-10px'>
          <div className='flex items-center gap-10px min-w-0'>
            <div
              className='size-34px rd-10px flex items-center justify-center shrink-0'
              style={{ background: 'var(--sorbit-accent-bg, rgba(139, 92, 246, 0.16))' }}
            >
              <Lightning theme='outline' size='18' fill='var(--sorbit-accent-text, rgb(var(--primary-6)))' />
            </div>
            <div className='min-w-0'>
              <h1 className='m-0 text-18px md:text-20px font-600 text-t-primary leading-tight'>
                Pusat Otomatisasi & Jadwal
              </h1>
              <p className='m-0 mt-2px text-12px text-t-secondary'>
                Pantau semua pekerjaan latar belakang Sorbit dan jalankan ulang dengan 1 ketuk.
              </p>
            </div>
          </div>

          <div className='flex items-center gap-8px flex-wrap'>
            <Button size='small' onClick={() => void navigate('/scheduled')}>
              Tugas Terjadwal
            </Button>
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
        </div>

        {/* Alur Kerja 1-Ketuk (Playbooks) */}
        <div className='flex flex-col gap-8px'>
          <div className='text-13px font-600 text-t-primary'>Alur Kerja 1-Ketuk (Playbooks)</div>
          <div className='grid grid-cols-1 md:grid-cols-2 gap-10px'>
            {PLAYBOOKS.map((pb) => {
              const running = playbookAktif === pb.id;
              return (
                <div
                  key={pb.id}
                  className='p-12px rd-12px flex flex-col justify-between gap-10px box-border min-w-0'
                  style={{
                    background: 'rgba(var(--sorbit-accent-rgb, 139, 92, 246), 0.08)',
                    border: '1px solid rgba(var(--sorbit-accent-rgb, 139, 92, 246), 0.28)',
                  }}
                >
                  <div>
                    <div className='text-14px font-600 text-t-primary'>{pb.nama}</div>
                    <div className='mt-3px text-12px text-t-secondary leading-relaxed'>{pb.deskripsi}</div>
                    <div className='mt-8px flex flex-wrap items-center gap-6px'>
                      {pb.langkah.map((step, idx) => {
                        const st = progresPlaybook[`${pb.id}:${step.id}`];
                        const color =
                          st === 'selesai' ? 'green' : st === 'gagal' ? 'red' : st === 'berjalan' ? 'arcoblue' : 'gray';
                        return (
                          <Tag key={step.id} size='small' color={color}>
                            {idx + 1}. {step.label}
                            {st === 'berjalan' ? ' …' : st === 'selesai' ? ' ✓' : st === 'gagal' ? ' ✕' : ''}
                          </Tag>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <Button
                      size='small'
                      type='primary'
                      loading={running}
                      disabled={Boolean(playbookAktif && !running)}
                      icon={<PlayOne theme='outline' size='13' />}
                      onClick={() => void jalankanPlaybook(pb)}
                    >
                      {running ? 'Menjalankan rangkaian...' : `Jalankan ${pb.nama}`}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Layanan VPS ringkas */}
        {data && data.layanan.length > 0 && (
          <div
            className='p-12px rd-12px flex flex-wrap items-center gap-8px'
            style={{ background: 'var(--color-fill-2)', border: '1px solid var(--color-border-2)' }}
          >
            <span className='text-12px font-500 text-t-secondary mr-4px'>Layanan aktif:</span>
            {data.layanan.map((svc) => (
              <span
                key={svc.unit}
                className='inline-flex items-center gap-6px px-9px py-3px rd-999px text-12px'
                style={{
                  background: svc.aktif ? 'rgba(34, 197, 94, 0.14)' : 'var(--color-fill-3)',
                  color: svc.aktif ? 'rgb(var(--success-6))' : 'var(--text-secondary)',
                }}
              >
                <span
                  className='inline-block size-6px rd-full'
                  style={{ background: svc.aktif ? 'rgb(var(--success-6))' : 'var(--text-secondary)' }}
                />
                <span>{svc.nama}</span>
              </span>
            ))}
          </div>
        )}

        {loading && !data ? (
          <div className='py-48px flex items-center justify-center'>
            <Spin tip='Memuat pusat otomatisasi...' />
          </div>
        ) : galatMuat && !data ? (
          <div
            className='p-16px rd-12px text-13px text-t-secondary'
            style={{ background: 'var(--color-fill-2)', border: '1px solid var(--color-border-2)' }}
          >
            {galatMuat}
          </div>
        ) : (
          <div className='grid grid-cols-1 md:grid-cols-2 gap-12px'>
            {(data?.otomatisasi ?? []).map((item) => {
              const running = Boolean(sedangJalan[item.id]);
              const hasil = hasilTerakhir[item.id];
              return (
                <div
                  key={item.id}
                  className='p-14px rd-12px flex flex-col justify-between gap-12px box-border min-w-0'
                  style={{ background: 'var(--color-fill-2)', border: '1px solid var(--color-border-2)' }}
                >
                  <div className='flex flex-col gap-6px min-w-0'>
                    <div className='flex items-start justify-between gap-8px'>
                      <div className='text-15px font-600 text-t-primary leading-snug'>{item.nama}</div>
                      {renderStatusTag(item.status)}
                    </div>
                    <div className='text-12px text-t-secondary leading-relaxed'>{item.deskripsi}</div>

                    <div className='mt-4px flex flex-wrap gap-x-12px gap-y-4px text-11px text-t-secondary'>
                      <span>Jadwal: {item.jadwal}</span>
                      {item.terakhirJalan && <span>Terakhir: {item.terakhirJalan}</span>}
                    </div>

                    <div
                      className='mt-4px px-10px py-8px rd-8px text-12px text-t-primary leading-relaxed'
                      style={{ background: 'var(--color-fill-1)' }}
                    >
                      {item.ringkasan}
                    </div>

                    {hasil && (
                      <pre
                        className='m-0 mt-4px p-8px rd-8px text-11px overflow-x-auto max-h-140px overflow-y-auto whitespace-pre-wrap break-words'
                        style={{
                          background: hasil.ok ? 'rgba(34, 197, 94, 0.08)' : 'rgba(239, 68, 68, 0.1)',
                          border: `1px solid ${hasil.ok ? 'rgba(34, 197, 94, 0.25)' : 'rgba(239, 68, 68, 0.3)'}`,
                          color: 'var(--text-primary)',
                        }}
                      >
                        {hasil.ok ? hasil.keluaran : hasil.galat || hasil.keluaran}
                      </pre>
                    )}
                  </div>

                  <div className='flex items-center justify-between gap-8px pt-4px border-t border-solid border-[var(--color-border-1)]'>
                    <Button
                      size='small'
                      type='primary'
                      disabled={!item.tersedia}
                      loading={running}
                      icon={<PlayOne theme='outline' size='14' />}
                      onClick={() => void jalankanSekarang(item)}
                    >
                      {running ? 'Menjalankan...' : 'Jalankan Sekarang'}
                    </Button>
                    {item.tautan && (
                      <Button
                        size='small'
                        type='text'
                        onClick={() => void navigate(item.tautan!)}
                      >
                        <span className='inline-flex items-center gap-3px'>
                          <span>Buka</span>
                          <Right theme='outline' size='13' />
                        </span>
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default OtomatisasiPage;

/**
 * Dasbor Token, Kuota, & Performa Agen (`/statistik`) — Refined Cosmic Glass.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, InputNumber, Message, Modal, Popconfirm, Switch } from '@arco-design/web-react';
import {
  AlarmClock,
  ChartHistogram,
  Delete,
  Lightning,
  Refresh,
  Right,
  SettingTwo,
} from '@icon-park/react';
import {
  computeQuotaBars,
  formatBiaya,
  formatDurasiSingkat,
  formatTanggalPendek,
  formatTokenRingkas,
  formatWaktuRelatif,
  type StatistikBatas,
  type StatistikRingkasanResponse,
} from './statistikUtils';

type RentangHari = 7 | 14 | 30;
type ModeGrafik = 'token' | 'aktivitas';

const StatistikPage: React.FC = () => {
  const navigate = useNavigate();
  const [hari, setHari] = useState<RentangHari>(14);
  const [data, setData] = useState<StatistikRingkasanResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [modeGrafik, setModeGrafik] = useState<ModeGrafik>('aktivitas');
  const [modeManual, setModeManual] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  // Modal pengaturan batas kuota
  const [modalBatas, setModalBatas] = useState(false);
  const [formBatas, setFormBatas] = useState<StatistikBatas>({
    dailyTokens: 0,
    monthlyTokens: 0,
    dailyCost: 0,
    monthlyCost: 0,
    notifAktif: true,
  });
  const [menyimpanBatas, setMenyimpanBatas] = useState(false);

  const muat = useCallback(async (rentang: RentangHari) => {
    setLoading(true);
    try {
      const r = await fetch(`/statistik-api/ringkasan?hari=${rentang}`, { cache: 'no-store' });
      if (!r.ok) {
        Message.error('Gagal memuat data statistik.');
        return;
      }
      const json = (await r.json()) as StatistikRingkasanResponse;
      setData(json);
      if (!modeManual) {
        const adaToken = json.trenHarian.some((d) => d.tokens > 0);
        setModeGrafik(adaToken ? 'token' : 'aktivitas');
      }
      if (json.trenHarian.length > 0) {
        setSelectedDay((prev) =>
          prev && json.trenHarian.some((d) => d.day === prev) ? prev : json.trenHarian[json.trenHarian.length - 1].day
        );
      }
    } catch {
      Message.error('Tidak bisa terhubung ke layanan statistik.');
    } finally {
      setLoading(false);
    }
  }, [modeManual]);

  useEffect(() => {
    void muat(hari);
  }, [hari, muat]);

  const bukaModalBatas = () => {
    if (data?.token.batas) {
      setFormBatas({ ...data.token.batas });
    }
    setModalBatas(true);
  };

  const simpanBatas = async () => {
    setMenyimpanBatas(true);
    try {
      const r = await fetch('/statistik-api/batas', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(formBatas),
      });
      if (!r.ok) {
        Message.error('Gagal menyimpan batas kuota.');
        return;
      }
      Message.success('Batas kuota & peringatan disimpan di server.');
      setModalBatas(false);
      void muat(hari);
    } finally {
      setMenyimpanBatas(false);
    }
  };

  const resetTokenServer = async () => {
    const r = await fetch('/statistik-api/reset', { method: 'POST' });
    if (r.ok) {
      Message.success('Catatan token terukur direset (batas kuota tetap disimpan).');
      void muat(hari);
    }
  };

  const quotaBars = useMemo(() => {
    if (!data) return [];
    return computeQuotaBars(data.token.hariIni, data.token.bulanIni, data.token.batas, data.currency);
  }, [data]);

  const tren = data?.trenHarian ?? [];
  const maxBar = useMemo(() => {
    if (tren.length === 0) return 1;
    const vals = tren.map((d) => (modeGrafik === 'token' ? d.tokens : d.pesan + d.langkahAlat));
    return Math.max(1, ...vals);
  }, [tren, modeGrafik]);

  const detailHari = useMemo(() => {
    if (tren.length === 0) return null;
    return tren.find((d) => d.day === selectedDay) ?? tren[tren.length - 1];
  }, [tren, selectedDay]);

  const maxAgenBeban = useMemo(() => {
    const list = data?.agen.daftar ?? [];
    if (list.length === 0) return 1;
    return Math.max(1, ...list.map((a) => (a.tokens > 0 ? a.tokens : a.alat7Hari + a.pesan7Hari * 3)));
  }, [data]);

  const totalModelTokens = useMemo(() => {
    const list = data?.token.perModel ?? [];
    return Math.max(1, list.reduce((acc, m) => acc + m.tokens, 0));
  }, [data]);

  return (
    <div className='flex flex-col h-full min-h-0 bg-1'>
      {/* Header */}
      <div className='shrink-0 border-b border-solid border-[var(--color-border-2)] px-14px py-11px'>
        <div className='max-w-860px mx-auto flex items-center gap-8px flex-wrap'>
          <div className='flex-1 min-w-140px'>
            <div className='text-16px font-[600] text-t-primary leading-tight'>Statistik &amp; Kuota</div>
            <div className='text-11px text-t-secondary mt-2px'>
              Token terukur lintas perangkat &amp; performa agen real-time
            </div>
          </div>
          <div className='flex items-center gap-6px shrink-0'>
            <Button
              size='small'
              type='secondary'
              loading={loading}
              icon={<Refresh theme='outline' size='14' fill='currentColor' />}
              onClick={() => void muat(hari)}
              aria-label='Segarkan statistik'
            />
            <Button
              size='small'
              type='primary'
              icon={<SettingTwo theme='outline' size='14' fill='currentColor' />}
              onClick={bukaModalBatas}
            >
              Batas Kuota
            </Button>
          </div>
        </div>
      </div>

      {/* Konten Scrollable */}
      <div className='flex-1 min-h-0 overflow-y-auto px-14px py-12px pb-32px'>
        <div className='max-w-860px mx-auto flex flex-col gap-12px'>
          {/* Baris Pilih Rentang + Badge Tersinkron */}
          <div className='flex items-center justify-between gap-8px flex-wrap'>
            <div className='inline-flex items-center gap-4px p-3px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)]'>
              {([7, 14, 30] as RentangHari[]).map((r) => {
                const aktif = hari === r;
                return (
                  <button
                    key={r}
                    type='button'
                    className='px-10px py-4px rd-7px text-12px font-[600] cursor-pointer border border-solid transition-colors'
                    style={{
                      background: aktif ? 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.25))' : 'transparent',
                      borderColor: aktif ? 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.5))' : 'transparent',
                      color: aktif ? 'var(--color-text-1)' : 'var(--color-text-2)',
                    }}
                    onClick={() => setHari(r)}
                  >
                    {r} Hari
                  </button>
                );
              })}
            </div>
            <span
              className='text-11px font-[600] px-9px py-3px rd-999px border border-solid'
              style={{
                background: 'rgba(16, 185, 129, 0.12)',
                borderColor: 'rgba(52, 211, 153, 0.3)',
                color: '#6ee7b7',
              }}
            >
              ● Tersinkron Server
            </span>
          </div>

          {/* 4 Kartu KPI */}
          <div className='grid grid-cols-2 md:grid-cols-4 gap-8px'>
            <div
              className='p-12px rd-14px bg-fill-1 border border-solid'
              style={{ borderColor: 'var(--sorbit-accent-border, var(--color-border-2))' }}
            >
              <div className='text-11px text-t-secondary'>Token Hari Ini</div>
              <div className='text-20px font-[700] text-t-primary mt-3px'>
                {formatTokenRingkas(data?.token.hariIni.tokens ?? 0)}
              </div>
              <div className='text-11px text-t-tertiary mt-3px'>
                {data && data.token.hariIni.cost > 0 ? `${formatBiaya(data.token.hariIni.cost, data.currency)} · ` : ''}
                {data?.token.hariIni.turns ?? 0} giliran
              </div>
            </div>

            <div className='p-12px rd-14px bg-fill-1 border border-solid border-[var(--color-border-2)]'>
              <div className='text-11px text-t-secondary'>Token Bulan Ini</div>
              <div className='text-20px font-[700] text-t-primary mt-3px'>
                {formatTokenRingkas(data?.token.bulanIni.tokens ?? 0)}
              </div>
              <div className='text-11px text-t-tertiary mt-3px'>
                {data && data.token.bulanIni.cost > 0 ? `${formatBiaya(data.token.bulanIni.cost, data.currency)} · ` : ''}
                {data?.token.bulanIni.turns ?? 0} giliran
              </div>
            </div>

            <div className='p-12px rd-14px bg-fill-1 border border-solid border-[var(--color-border-2)]'>
              <div className='text-11px text-t-secondary'>Aktivitas 7 Hari</div>
              <div className='text-20px font-[700] text-t-primary mt-3px'>
                {formatTokenRingkas(data?.aktivitas7Hari.total ?? 0)}
              </div>
              <div className='text-11px text-t-tertiary mt-3px'>
                {data?.aktivitas7Hari.pesan ?? 0} pesan · {data?.aktivitas7Hari.langkahAlat ?? 0} alat
              </div>
            </div>

            <div className='p-12px rd-14px bg-fill-1 border border-solid border-[var(--color-border-2)]'>
              <div className='text-11px text-t-secondary'>Agen &amp; Cron</div>
              <div className='text-20px font-[700] text-t-primary mt-3px'>
                {data?.agen.online ?? 0} / {data?.agen.total ?? 0}
              </div>
              <div className='text-11px mt-3px' style={{ color: '#6ee7b7' }}>
                Online · Cron {data?.cron.tingkatSuksesPersen ?? 100}% ok
              </div>
            </div>
          </div>

          {/* Kartu Monitor Batas Kuota */}
          <div className='p-14px rd-14px bg-fill-1 border border-solid border-[var(--color-border-2)] flex flex-col gap-10px'>
            <div className='flex items-center justify-between gap-8px flex-wrap'>
              <div className='text-13px font-[600] text-t-primary'>Monitor Batas Kuota</div>
              <span className='text-11px text-t-tertiary'>
                {data?.token.batas.notifAktif ? 'Notifikasi HP & Telegram aktif' : 'Notifikasi kuota mati'}
              </span>
            </div>
            {quotaBars.length === 0 ? (
              <div className='flex items-center justify-between gap-10px flex-wrap text-12px text-t-secondary'>
                <span>Belum ada batas kuota aktif. Atur batas agar Sorbit mengingatkan otomatis ke HP Bos.</span>
                <Button size='mini' type='secondary' onClick={bukaModalBatas}>
                  Atur Sekarang
                </Button>
              </div>
            ) : (
              <div className='flex flex-col gap-10px'>
                {quotaBars.map((q) => {
                  const warnaFill =
                    q.status === 'terlampaui'
                      ? 'linear-gradient(90deg, #f43f5e, #fb7185)'
                      : q.status === 'waspada'
                        ? 'linear-gradient(90deg, #f59e0b, #fbbf24)'
                        : 'linear-gradient(90deg, #22d3ee, rgb(var(--sorbit-accent-rgb, 139, 92, 246)))';
                  const warnaTeks =
                    q.status === 'terlampaui' ? '#fda4af' : q.status === 'waspada' ? '#fde68a' : 'var(--color-text-1)';
                  return (
                    <div key={q.key} className='flex flex-col gap-4px'>
                      <div className='flex items-center justify-between text-12px'>
                        <span className='text-t-secondary'>{q.label}</span>
                        <span style={{ color: warnaTeks, fontWeight: 600 }}>
                          {q.terpakaiText} / {q.batasText} ({q.persen}%)
                        </span>
                      </div>
                      <div className='h-7px rd-999px bg-fill-3 overflow-hidden'>
                        <div
                          className='h-full rd-999px transition-all duration-300'
                          style={{ width: `${Math.min(100, Math.max(2, q.persen))}%`, background: warnaFill }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Grafik Tren Harian Interaktif */}
          <div className='p-14px rd-14px bg-fill-1 border border-solid border-[var(--color-border-2)] flex flex-col gap-10px'>
            <div className='flex items-center justify-between gap-8px flex-wrap'>
              <div className='flex items-center gap-6px'>
                <ChartHistogram theme='outline' size='15' fill='currentColor' className='text-t-secondary' />
                <span className='text-13px font-[600] text-t-primary'>Tren {hari} Hari Terakhir</span>
              </div>
              <div className='inline-flex items-center gap-4px p-2px rd-8px bg-fill-2 border border-solid border-[var(--color-border-2)]'>
                {(
                  [
                    { key: 'token', label: 'Token' },
                    { key: 'aktivitas', label: 'Aktivitas' },
                  ] as Array<{ key: ModeGrafik; label: string }>
                ).map((m) => (
                  <button
                    key={m.key}
                    type='button'
                    className='px-8px py-3px rd-6px text-11px font-[600] cursor-pointer border-none'
                    style={{
                      background:
                        modeGrafik === m.key
                          ? 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.28))'
                          : 'transparent',
                      color: modeGrafik === m.key ? 'var(--color-text-1)' : 'var(--color-text-2)',
                    }}
                    onClick={() => {
                      setModeManual(true);
                      setModeGrafik(m.key);
                    }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className='flex items-end gap-4px pt-6px' style={{ height: 132 }}>
              {tren.map((item) => {
                const val = modeGrafik === 'token' ? item.tokens : item.pesan + item.langkahAlat;
                const hPct = val > 0 ? Math.max(6, Math.round((val / maxBar) * 100)) : 3;
                const aktif = detailHari?.day === item.day;
                return (
                  <button
                    key={item.day}
                    type='button'
                    className='flex-1 h-full flex flex-col items-center justify-end gap-4px bg-transparent border-none p-0 cursor-pointer'
                    onClick={() => setSelectedDay(item.day)}
                    title={`${item.day}: ${val}`}
                  >
                    <div
                      className='w-full rd-t-5px rd-b-2px transition-all duration-150'
                      style={{
                        height: `${hPct}%`,
                        background:
                          val > 0
                            ? aktif
                              ? 'linear-gradient(180deg, #22d3ee, rgb(var(--sorbit-accent-rgb, 139, 92, 246)))'
                              : 'linear-gradient(180deg, rgba(var(--sorbit-accent-rgb, 139, 92, 246), 0.78), rgba(56, 189, 248, 0.65))'
                            : 'rgba(148, 163, 184, 0.2)',
                        opacity: aktif || val === 0 ? 1 : 0.78,
                      }}
                    />
                    <span
                      className='text-9px leading-none'
                      style={{
                        color: aktif ? '#38bdf8' : 'var(--color-text-3)',
                        fontWeight: aktif ? 700 : 400,
                      }}
                    >
                      {tren.length <= 14 || Number(item.day.slice(8)) % 3 === 0 ? item.day.slice(8) : ''}
                    </span>
                  </button>
                );
              })}
            </div>

            {detailHari && (
              <div className='px-10px py-8px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] flex items-center justify-between gap-8px flex-wrap text-11px'>
                <span className='text-t-primary font-[600]'>
                  {formatTanggalPendek(detailHari.day)} ·{' '}
                  {modeGrafik === 'token'
                    ? `${formatTokenRingkas(detailHari.tokens)} token`
                    : `${detailHari.pesan} pesan · ${detailHari.langkahAlat} langkah alat`}
                </span>
                <span className='text-t-tertiary'>
                  {modeGrafik === 'token'
                    ? `${detailHari.turns} giliran · ${detailHari.pesan} pesan · ${detailHari.langkahAlat} alat`
                    : `${formatTokenRingkas(detailHari.tokens)} token terukur`}
                </span>
              </div>
            )}
          </div>

          {/* Grid 2 Kolom Desktop: Kesehatan Agen + Performa Cron */}
          <div className='grid grid-cols-1 md:grid-cols-2 gap-12px'>
            {/* Kesehatan & Beban Agen */}
            <div className='p-14px rd-14px bg-fill-1 border border-solid border-[var(--color-border-2)] flex flex-col gap-10px'>
              <div className='flex items-center justify-between gap-8px'>
                <span className='text-13px font-[600] text-t-primary'>Kesehatan &amp; Beban Agen</span>
                <span className='text-11px' style={{ color: '#6ee7b7' }}>
                  {data?.agen.online ?? 0} Online · {(data?.agen.total ?? 0) - (data?.agen.online ?? 0)} Offline
                </span>
              </div>

              <div className='flex flex-col gap-8px'>
                {(data?.agen.daftar ?? []).map((ag) => {
                  const beban = ag.tokens > 0 ? ag.tokens : ag.alat7Hari + ag.pesan7Hari * 3;
                  const pct = Math.min(100, Math.max(4, Math.round((beban / maxAgenBeban) * 100)));
                  const isOn = ag.status === 'online';
                  return (
                    <div
                      key={ag.id}
                      className='p-10px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] flex flex-col gap-5px'
                    >
                      <div className='flex items-center gap-7px'>
                        <span
                          className='size-8px rd-full shrink-0'
                          style={{ background: isOn ? '#34d399' : '#64748b' }}
                        />
                        <span className='text-12px font-[600] text-t-primary truncate flex-1'>{ag.nama}</span>
                        <span className='text-11px font-[600] shrink-0' style={{ color: isOn ? '#7dd3fc' : 'var(--color-text-3)' }}>
                          {ag.tokens > 0
                            ? `${formatTokenRingkas(ag.tokens)} token`
                            : `${ag.alat7Hari} alat · ${ag.pesan7Hari} pesan`}
                        </span>
                      </div>
                      <div className='h-4px rd-999px bg-fill-3 overflow-hidden'>
                        <div
                          className='h-full rd-999px'
                          style={{
                            width: `${pct}%`,
                            background: 'linear-gradient(90deg, #22d3ee, rgb(var(--sorbit-accent-rgb, 139, 92, 246)))',
                            opacity: isOn ? 1 : 0.45,
                          }}
                        />
                      </div>
                      <div className='flex items-center justify-between text-10px text-t-tertiary gap-6px'>
                        <span className='truncate'>
                          {ag.modelId ? `${ag.modelId} · ` : ''}
                          {ag.alat7Hari} alat · {ag.pesan7Hari} pesan (7 hr)
                        </span>
                        <span className='shrink-0'>
                          {isOn ? `Aktif ${formatWaktuRelatif(ag.terakhirSukses)}` : 'Offline'}
                        </span>
                      </div>
                    </div>
                  );
                })}
                {(data?.agen.daftar.length ?? 0) === 0 && (
                  <div className='py-14px text-center text-12px text-t-tertiary'>Belum ada agen aktif tercatat.</div>
                )}
              </div>

              {/* Rincian Model Utama bila ada */}
              {data && data.token.perModel.length > 0 && (
                <div className='pt-8px border-t border-solid border-[var(--color-border-2)] flex flex-col gap-6px'>
                  <div className='text-12px font-[600] text-t-secondary'>Distribusi Model Terukur</div>
                  {data.token.perModel.slice(0, 5).map((m) => {
                    const pct = Math.round((m.tokens / totalModelTokens) * 100);
                    return (
                      <div key={m.modelId} className='flex flex-col gap-3px'>
                        <div className='flex items-center justify-between text-11px'>
                          <span className='text-t-primary truncate'>{m.modelId}</span>
                          <span className='text-t-secondary shrink-0'>
                            {pct}% ({formatTokenRingkas(m.tokens)})
                          </span>
                        </div>
                        <div className='h-4px rd-999px bg-fill-3 overflow-hidden'>
                          <div
                            className='h-full rd-999px'
                            style={{
                              width: `${Math.max(4, pct)}%`,
                              background: 'linear-gradient(90deg, #22d3ee, rgb(var(--sorbit-accent-rgb, 139, 92, 246)))',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Performa Tugas Terjadwal & Cron Otonom */}
            <div className='p-14px rd-14px bg-fill-1 border border-solid border-[var(--color-border-2)] flex flex-col gap-10px'>
              <div className='flex items-center justify-between gap-8px'>
                <div className='flex items-center gap-6px'>
                  <AlarmClock theme='outline' size='14' fill='currentColor' className='text-t-secondary' />
                  <span className='text-13px font-[600] text-t-primary'>Tugas Terjadwal Otonom</span>
                </div>
                <span className='text-11px' style={{ color: '#7dd3fc' }}>
                  Daemon 24/7 aktif
                </span>
              </div>

              <div className='grid grid-cols-3 gap-6px'>
                <div className='p-8px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] text-center'>
                  <div className='text-16px font-[700]' style={{ color: '#6ee7b7' }}>
                    {data?.cron.tingkatSuksesPersen ?? 100}%
                  </div>
                  <div className='text-10px text-t-tertiary mt-2px'>Sukses</div>
                </div>
                <div className='p-8px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] text-center'>
                  <div className='text-16px font-[700] text-t-primary'>{data?.cron.totalJalan ?? 0}x</div>
                  <div className='text-10px text-t-tertiary mt-2px'>Total Jalan</div>
                </div>
                <div className='p-8px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] text-center'>
                  <div className='text-16px font-[700]' style={{ color: '#7dd3fc' }}>
                    {data?.cron.totalAutoIzin ?? 0}
                  </div>
                  <div className='text-10px text-t-tertiary mt-2px'>Auto-Izin</div>
                </div>
              </div>

              <div className='flex flex-col gap-8px'>
                {(data?.cron.jadwal ?? []).map((job) => {
                  const isOk = job.statusTerakhir === 'ok';
                  const isErr = job.statusTerakhir === 'error';
                  return (
                    <div
                      key={job.id}
                      className='p-10px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] cursor-pointer hover:bg-fill-3 transition-colors flex flex-col gap-4px'
                      onClick={() => void navigate(`/scheduled/${encodeURIComponent(job.id)}`)}
                    >
                      <div className='flex items-center justify-between gap-6px'>
                        <span className='text-12px font-[600] text-t-primary truncate'>{job.nama}</span>
                        <span
                          className='text-10px font-[600] px-7px py-1px rd-999px shrink-0 border border-solid'
                          style={{
                            background: isErr
                              ? 'rgba(244, 63, 94, 0.16)'
                              : isOk
                                ? 'rgba(16, 185, 129, 0.16)'
                                : 'var(--color-fill-3)',
                            borderColor: isErr
                              ? 'rgba(251, 113, 133, 0.4)'
                              : isOk
                                ? 'rgba(52, 211, 153, 0.35)'
                                : 'var(--color-border-2)',
                            color: isErr ? '#fda4af' : isOk ? '#6ee7b7' : 'var(--color-text-2)',
                          }}
                        >
                          {isErr ? 'Gagal' : isOk ? 'Sukses' : job.enabled ? 'Aktif' : 'Jeda'}
                        </span>
                      </div>
                      <div className='flex items-center justify-between text-10px text-t-tertiary gap-6px'>
                        <span className='truncate'>{job.jadwal || 'Jadwal kustom'}</span>
                        <span className='shrink-0'>
                          {job.durasiRataMs > 0 ? `${formatDurasiSingkat(job.durasiRataMs)} · ` : ''}
                          {job.nextRunAt ? formatWaktuRelatif(job.nextRunAt) : `${job.runCount}x`}
                        </span>
                      </div>
                      {isErr && job.errorTerakhir && (
                        <div className='text-10px text-[#fda4af] truncate'>{job.errorTerakhir}</div>
                      )}
                    </div>
                  );
                })}
                {(data?.cron.jadwal.length ?? 0) === 0 && (
                  <div className='py-14px text-center text-12px text-t-tertiary'>Belum ada tugas terjadwal.</div>
                )}
              </div>
            </div>
          </div>

          {/* Top Percakapan Terpadat */}
          <div className='p-14px rd-14px bg-fill-1 border border-solid border-[var(--color-border-2)] flex flex-col gap-10px'>
            <div className='flex items-center justify-between gap-8px'>
              <div className='flex items-center gap-6px'>
                <Lightning theme='outline' size='14' fill='currentColor' className='text-t-secondary' />
                <span className='text-13px font-[600] text-t-primary'>Percakapan Terpadat (7 Hari &amp; Token)</span>
              </div>
              <span className='text-11px text-t-tertiary'>Ketuk untuk buka</span>
            </div>

            <div className='flex flex-col gap-6px'>
              {(data?.topPercakapan ?? []).map((conv) => (
                <div
                  key={conv.id}
                  className='px-11px py-9px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] cursor-pointer hover:bg-fill-3 transition-colors flex items-center justify-between gap-10px'
                  onClick={() => void navigate(`/conversation/${encodeURIComponent(conv.id)}`)}
                >
                  <div className='min-w-0 flex-1'>
                    <div className='text-13px font-[600] text-t-primary truncate'>{conv.judul}</div>
                    <div className='text-11px text-t-tertiary mt-2px truncate'>
                      {[conv.agentName, conv.modelId].filter(Boolean).join(' · ') || 'Percakapan'}
                      {' · '}
                      {conv.pesan} pesan · {conv.langkahAlat} alat
                    </div>
                  </div>
                  <div className='flex items-center gap-6px shrink-0'>
                    <span className='text-12px font-[600]' style={{ color: '#7dd3fc' }}>
                      {conv.tokens > 0 ? `${formatTokenRingkas(conv.tokens)} tk` : `${conv.langkahAlat} alat`}
                    </span>
                    <Right theme='outline' size='14' fill='currentColor' className='text-t-tertiary' />
                  </div>
                </div>
              ))}
              {(data?.topPercakapan.length ?? 0) === 0 && (
                <div className='py-14px text-center text-12px text-t-tertiary'>Belum ada percakapan aktif tercatat.</div>
              )}
            </div>
          </div>

          <div className='text-11px text-t-tertiary text-center px-8px'>
            Token terukur berasal dari laporan resmi penyedia (`acp_context_usage`) tersinkron lintas perangkat; aktivitas pesan, alat, agen, dan cron dibaca langsung (read-only) dari server Sorbit.
          </div>
        </div>
      </div>

      {/* Modal Atur Batas Kuota & Notifikasi */}
      <Modal
        visible={modalBatas}
        title='Atur Batas Kuota & Peringatan'
        footer={
          <div className='flex items-center justify-between gap-8px flex-wrap'>
            <Popconfirm
              title='Reset catatan token server? Batas kuota tetap dipertahankan.'
              onOk={() => void resetTokenServer()}
            >
              <Button size='small' type='text' status='danger' icon={<Delete theme='outline' size='13' fill='currentColor' />}>
                Reset Token
              </Button>
            </Popconfirm>
            <div className='flex items-center gap-6px'>
              <Button size='small' type='secondary' onClick={() => setModalBatas(false)}>
                Batal
              </Button>
              <Button size='small' type='primary' loading={menyimpanBatas} onClick={() => void simpanBatas()}>
                Simpan Batas
              </Button>
            </div>
          </div>
        }
        onCancel={() => setModalBatas(false)}
        style={{ width: 'min(460px, 94vw)' }}
        unmountOnExit
      >
        <div className='flex flex-col gap-12px'>
          <div className='text-12px text-t-secondary'>
            Tersimpan di server &amp; berlaku lintas HP/Laptop. Kosongkan atau isi 0 untuk mematikan batas tertentu.
          </div>
          <div className='grid grid-cols-1 sm:grid-cols-2 gap-10px'>
            <div>
              <div className='text-12px text-t-secondary mb-4px'>Batas Token Harian</div>
              <InputNumber
                min={0}
                precision={0}
                hideControl
                value={formBatas.dailyTokens || undefined}
                placeholder='Mati (mis. 300000)'
                style={{ width: '100%' }}
                onChange={(v) => setFormBatas((p) => ({ ...p, dailyTokens: typeof v === 'number' ? v : 0 }))}
              />
            </div>
            <div>
              <div className='text-12px text-t-secondary mb-4px'>Batas Token Bulanan</div>
              <InputNumber
                min={0}
                precision={0}
                hideControl
                value={formBatas.monthlyTokens || undefined}
                placeholder='Mati (mis. 3000000)'
                style={{ width: '100%' }}
                onChange={(v) => setFormBatas((p) => ({ ...p, monthlyTokens: typeof v === 'number' ? v : 0 }))}
              />
            </div>
            <div>
              <div className='text-12px text-t-secondary mb-4px'>Batas Biaya Harian ({data?.currency || 'USD'})</div>
              <InputNumber
                min={0}
                precision={2}
                hideControl
                value={formBatas.dailyCost || undefined}
                placeholder='Mati (mis. 2.00)'
                style={{ width: '100%' }}
                onChange={(v) => setFormBatas((p) => ({ ...p, dailyCost: typeof v === 'number' ? v : 0 }))}
              />
            </div>
            <div>
              <div className='text-12px text-t-secondary mb-4px'>Batas Biaya Bulanan ({data?.currency || 'USD'})</div>
              <InputNumber
                min={0}
                precision={2}
                hideControl
                value={formBatas.monthlyCost || undefined}
                placeholder='Mati (mis. 25.00)'
                style={{ width: '100%' }}
                onChange={(v) => setFormBatas((p) => ({ ...p, monthlyCost: typeof v === 'number' ? v : 0 }))}
              />
            </div>
          </div>

          <label className='flex items-center justify-between gap-10px p-10px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] cursor-pointer'>
            <div>
              <div className='text-12px font-[600] text-t-primary'>Notifikasi Proaktif APK &amp; Telegram</div>
              <div className='text-11px text-t-secondary mt-2px'>
                Kirim peringatan otomatis ke HP Bos maks. 1x per periode bila batas terlampaui.
              </div>
            </div>
            <Switch
              size='small'
              checked={formBatas.notifAktif}
              onChange={(v) => setFormBatas((p) => ({ ...p, notifAktif: v }))}
            />
          </label>
        </div>
      </Modal>
    </div>
  );
};

export default StatistikPage;

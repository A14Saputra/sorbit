import React, { useCallback, useEffect, useState } from 'react';
import { Down, Inbox, Refresh, Up } from '@icon-park/react';
import { useNavigate } from 'react-router-dom';
import { isElectronDesktop, openExternalUrl } from '@/renderer/utils/platform';

type ProyekInbox = {
  nomor: number;
  judul: string;
  url: string;
  saranBid?: number;
  bidCount?: number;
  skor?: number;
};

type RingkasanInbox = {
  ok: boolean;
  freelance: {
    tersedia: boolean;
    waktuWib: string | null;
    totalDitemukan: number;
    adaBalasanBid: boolean;
    ringkasanBid: string | null;
    pilihan: ProyekInbox[];
  };
  memoriUsulan: {
    menunggu: number;
    contoh: Array<{ id: string; ringkasan: string }>;
  };
  tugasAktif?: {
    jumlah: number;
    contoh: Array<{ id: string; judul: string; prioritas: string }>;
  };
  briefing?: {
    waktuWib: string;
    ringkasan: string;
    poin: string[];
  } | null;
};

interface SorbitAgentInboxProps {
  onPickPrompt: (prompt: string) => void;
}

function formatRupiah(nominal?: number): string {
  if (!nominal || nominal <= 0) return '';
  return `Rp ${nominal.toLocaleString('id-ID')}`;
}

const SorbitAgentInbox: React.FC<SorbitAgentInboxProps> = ({ onPickPrompt }) => {
  const navigate = useNavigate();
  const isElectron = isElectronDesktop();
  const [data, setData] = useState<RingkasanInbox | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);

  const muat = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/inbox-api/ringkasan', { credentials: 'include' });
      if (!res.ok) return;
      const json = (await res.json()) as RingkasanInbox;
      if (json?.ok) setData(json);
    } catch {
      // Abaikan diam-diam bila endpoint belum aktif
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isElectron) {
      void muat();
    }
  }, [isElectron, muat]);

  if (isElectron || !data) return null;

  const jumlahProyek = data.freelance.pilihan.length;
  const jumlahUsulan = data.memoriUsulan.menunggu;
  const jumlahTugas = data.tugasAktif?.jumlah ?? 0;
  const adaBalasan = data.freelance.adaBalasanBid;
  const briefing = data.briefing ?? null;

  if (jumlahProyek === 0 && jumlahUsulan === 0 && jumlahTugas === 0 && !adaBalasan && !briefing) return null;

  const ringkasHeader: string[] = [];
  if (adaBalasan) ringkasHeader.push('Balasan bid baru');
  if (jumlahTugas > 0) ringkasHeader.push(`${jumlahTugas} tugas aktif`);
  if (jumlahProyek > 0) ringkasHeader.push(`${jumlahProyek} proyek hari ini`);
  if (jumlahUsulan > 0) ringkasHeader.push(`${jumlahUsulan} usulan memori`);

  return (
    <div
      className='mt-14px w-full rd-14px border border-solid border-[var(--color-border-2)] overflow-hidden'
      style={{ background: 'var(--dialog-fill-0, var(--color-fill-2))' }}
      data-testid='sorbit-agent-inbox'
    >
      <div
        role='button'
        tabIndex={0}
        className='flex items-center justify-between gap-8px px-12px py-9px cursor-pointer select-none hover:bg-fill-3 transition-colors'
        onClick={() => setExpanded((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setExpanded((v) => !v);
          }
        }}
      >
        <div className='flex items-center gap-8px min-w-0'>
          <span
            className='inline-flex items-center justify-center w-24px h-24px rd-8px shrink-0'
            style={{
              background: 'var(--sorbit-accent-bg, rgba(139, 92, 246, 0.16))',
              color: 'var(--sorbit-accent-text, rgb(var(--primary-6)))',
            }}
          >
            <Inbox theme='outline' size='14' fill='currentColor' />
          </span>
          <div className='min-w-0'>
            <div className='text-12px font-600 text-t-primary flex items-center gap-6px'>
              <span>Ringkasan Agen</span>
              {adaBalasan && (
                <span className='px-6px py-1px rd-999px text-10px font-600 text-white bg-[rgb(var(--warning-6))]'>
                  Kabar Klien
                </span>
              )}
            </div>
            <div className='text-11px text-t-secondary truncate'>{ringkasHeader.join(' · ')}</div>
          </div>
        </div>
        <div className='flex items-center gap-4px shrink-0'>
          <button
            type='button'
            aria-label='Segarkan Ringkasan Agen'
            className='inline-flex items-center justify-center w-26px h-26px rd-8px border-none bg-transparent text-t-tertiary cursor-pointer hover:text-t-primary hover:bg-fill-3'
            onClick={(e) => {
              e.stopPropagation();
              void muat();
            }}
          >
            <Refresh theme='outline' size='13' fill='currentColor' className={loading ? 'animate-spin' : ''} />
          </button>
          <span className='inline-flex items-center text-t-tertiary'>
            {expanded ? <Up theme='outline' size='13' /> : <Down theme='outline' size='13' />}
          </span>
        </div>
      </div>

      {expanded && (
        <div className='px-12px pb-12px pt-4px flex flex-col gap-10px border-t border-solid border-[var(--color-border-2)]'>
          {adaBalasan && data.freelance.ringkasanBid && (
            <div className='px-10px py-8px rd-10px bg-fill-1 border border-solid border-[var(--color-border-2)] text-12px text-t-primary'>
              <div className='font-600 mb-2px text-[rgb(var(--warning-6))]'>Ada update percakapan bid aktif</div>
              <div className='text-t-secondary line-clamp-3 whitespace-pre-wrap'>{data.freelance.ringkasanBid}</div>
            </div>
          )}

          {jumlahProyek > 0 && (
            <div className='flex flex-col gap-6px'>
              <div className='flex items-center justify-between text-11px text-t-tertiary'>
                <span>Pilihan Proyek Harian ({data.freelance.waktuWib || 'Terbaru'})</span>
                <span>{data.freelance.totalDitemukan} dipindai</span>
              </div>
              {data.freelance.pilihan.map((proyek) => (
                <div
                  key={`${proyek.nomor}-${proyek.judul}`}
                  className='flex items-center justify-between gap-8px px-10px py-8px rd-10px bg-fill-1 border border-solid border-[var(--color-border-2)]'
                >
                  <div className='min-w-0 flex-1'>
                    <div className='text-12px font-600 text-t-primary truncate'>
                      #{proyek.nomor} · {proyek.judul}
                    </div>
                    <div className='text-11px text-t-tertiary'>
                      {[
                        formatRupiah(proyek.saranBid),
                        typeof proyek.bidCount === 'number' ? `${proyek.bidCount} bid` : '',
                        typeof proyek.skor === 'number' ? `Skor ${proyek.skor}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                  <div className='flex items-center gap-4px shrink-0'>
                    {proyek.url && (
                      <button
                        type='button'
                        className='px-8px py-4px rd-999px border border-solid border-[var(--color-border-2)] bg-fill-2 text-11px text-t-primary cursor-pointer'
                        onClick={() => void openExternalUrl(proyek.url)}
                      >
                        Buka
                      </button>
                    )}
                    <button
                      type='button'
                      className='px-9px py-4px rd-999px border-none text-11px font-500 text-white cursor-pointer'
                      style={{ backgroundColor: 'rgb(var(--primary-6))' }}
                      onClick={() =>
                        onPickPrompt(
                          `Saya pilih proyek #${proyek.nomor} (${proyek.judul}). Tolong siapkan draf bid, strategi harga, dan langkah pengerjaannya.`
                        )
                      }
                    >
                      Pilih #{proyek.nomor}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {briefing && briefing.poin.length > 0 && (
            <div className='px-10px py-8px rd-10px bg-fill-1 border border-solid border-[var(--color-border-2)]'>
              <div className='flex items-center justify-between gap-8px'>
                <span className='text-12px font-600 text-t-primary'>Briefing Hari Ini</span>
                {briefing.waktuWib && <span className='text-10px text-t-tertiary'>{briefing.waktuWib}</span>}
              </div>
              <ul className='m-0 mt-5px ps-16px flex flex-col gap-3px text-11px text-t-secondary'>
                {briefing.poin.map((p, idx) => (
                  <li key={idx}>{p}</li>
                ))}
              </ul>
            </div>
          )}

          {jumlahTugas > 0 && (
            <div className='flex items-center justify-between gap-8px px-10px py-8px rd-10px bg-fill-1 border border-solid border-[var(--color-border-2)]'>
              <div className='min-w-0'>
                <div className='text-12px font-600 text-t-primary'>{jumlahTugas} tugas fokus aktif</div>
                {data.tugasAktif?.contoh[0] && (
                  <div className='text-11px text-t-secondary truncate'>{data.tugasAktif.contoh[0].judul}</div>
                )}
              </div>
              <button
                type='button'
                className='shrink-0 px-10px py-5px rd-999px border-none text-11px font-500 text-white cursor-pointer'
                style={{ backgroundColor: 'rgb(var(--primary-6))' }}
                onClick={() => void navigate('/tugas')}
              >
                Buka Tugas
              </button>
            </div>
          )}

          {jumlahUsulan > 0 && (
            <div className='flex items-center justify-between gap-8px px-10px py-8px rd-10px bg-fill-1 border border-solid border-[var(--color-border-2)]'>
              <div className='min-w-0'>
                <div className='text-12px font-600 text-t-primary'>
                  {jumlahUsulan} usulan fakta baru untuk Memori Inti
                </div>
                {data.memoriUsulan.contoh[0] && (
                  <div className='text-11px text-t-secondary truncate'>{data.memoriUsulan.contoh[0].ringkasan}</div>
                )}
              </div>
              <button
                type='button'
                className='shrink-0 px-10px py-5px rd-999px border-none text-11px font-500 text-white cursor-pointer'
                style={{ backgroundColor: 'rgb(var(--primary-6))' }}
                onClick={() => void navigate('/catatan')}
              >
                Tinjau
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default SorbitAgentInbox;

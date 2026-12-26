/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { TChatConversation } from '@/common/config/storage';
import { Input, Modal } from '@arco-design/web-react';
import { Lightning, MessageOne, Notebook, Search } from '@icon-park/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

export const QUICK_JUMP_OPEN_EVENT = 'sorbit:open-quick-jump';

export function openQuickJump(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(QUICK_JUMP_OPEN_EVENT));
  }
}

type JumpResult = {
  id: string;
  grup: 'Halaman' | 'Percakapan' | 'Catatan & Memori';
  judul: string;
  subjudul?: string;
  aksi: () => void;
};

type CatatanDaftarItem = {
  path: string;
  nama: string;
  folder?: string;
};

type CatatanCariItem = {
  path: string;
  nama: string;
  cuplikan?: string;
};

const renderGroupIcon = (grup: JumpResult['grup']) => {
  if (grup === 'Catatan & Memori') {
    return <Notebook theme='outline' size='15' fill='rgb(var(--primary-6))' />;
  }
  if (grup === 'Percakapan') {
    return <MessageOne theme='outline' size='15' fill='currentColor' />;
  }
  return <Lightning theme='outline' size='15' fill='rgb(var(--primary-6))' />;
};

const QuickJumpModal: React.FC = () => {
  const navigate = useNavigate();
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [conversations, setConversations] = useState<TChatConversation[]>([]);
  const [recentNotes, setRecentNotes] = useState<CatatanDaftarItem[]>([]);
  const [searchNotes, setSearchNotes] = useState<CatatanCariItem[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const inputRef = useRef<{ focus?: () => void } | null>(null);

  const buka = useCallback(() => {
    setVisible(true);
    setQuery('');
    setActiveIndex(0);
  }, []);

  // Global shortcut Ctrl+K / Cmd+K and custom event
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setVisible((prev) => {
          const next = !prev;
          if (next) {
            setQuery('');
            setActiveIndex(0);
          }
          return next;
        });
      }
    };
    const onCustomOpen = () => buka();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener(QUICK_JUMP_OPEN_EVENT, onCustomOpen);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(QUICK_JUMP_OPEN_EVENT, onCustomOpen);
    };
  }, [buka]);

  // Load initial conversations & notes when opened
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;

    const timer = window.setTimeout(() => {
      inputRef.current?.focus?.();
    }, 60);

    void ipcBridge.database.getUserConversations
      .invoke({ limit: 50 })
      .then((result) => {
        const items = result?.items;
        if (!cancelled && Array.isArray(items)) {
          setConversations(
            items.filter((conv) => {
              const extra = conv.extra as { is_health_check?: boolean; team_id?: string; teamId?: string } | undefined;
              return extra?.is_health_check !== true && !extra?.team_id && !extra?.teamId;
            })
          );
        }
      })
      .catch(() => {
        // Ignore if database bridge is unavailable.
      });

    void fetch('/catatan-api/daftar', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { daftar?: CatatanDaftarItem[] } | null) => {
        if (!cancelled && Array.isArray(data?.daftar)) {
          setRecentNotes(data.daftar.slice(0, 6));
        }
      })
      .catch(() => {
        // Ignore when offline.
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [visible]);

  // Debounced note search when query is non-empty
  useEffect(() => {
    if (!visible) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchNotes([]);
      setLoadingNotes(false);
      return;
    }

    let cancelled = false;
    setLoadingNotes(true);
    const timer = window.setTimeout(() => {
      void fetch(`/catatan-api/cari?q=${encodeURIComponent(trimmed)}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { hasil?: CatatanCariItem[] } | null) => {
          if (!cancelled) {
            setSearchNotes(Array.isArray(data?.hasil) ? data.hasil.slice(0, 6) : []);
          }
        })
        .catch(() => {
          if (!cancelled) setSearchNotes([]);
        })
        .finally(() => {
          if (!cancelled) setLoadingNotes(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, visible]);

  const tutupDanJalan = useCallback((fn: () => void) => {
    setVisible(false);
    fn();
  }, []);

  const staticPages = useMemo<JumpResult[]>(
    () => [
      {
        id: 'page-guid',
        grup: 'Halaman',
        judul: 'Beranda & Chat Baru',
        subjudul: 'Pintasan cepat & kotak pesan agen',
        aksi: () => void navigate('/guid'),
      },
      {
        id: 'page-catatan',
        grup: 'Halaman',
        judul: 'Catatan & Memori',
        subjudul: 'Kelola memori jangka panjang dan usulan Auto-Distill',
        aksi: () => void navigate('/catatan'),
      },
      {
        id: 'page-brankas',
        grup: 'Halaman',
        judul: 'Brankas (Vault Rahasia Terenkripsi)',
        subjudul: 'Kelola login, kartu, API key, Form Aman, & riwayat audit',
        aksi: () => void navigate('/brankas'),
      },
      {
        id: 'page-statistik',
        grup: 'Halaman',
        judul: 'Statistik, Kuota, & Performa Agen',
        subjudul: 'Pantau token harian/bulanan, kesehatan agen, & cron otonom',
        aksi: () => void navigate('/statistik'),
      },
      {
        id: 'page-youtube',
        grup: 'Halaman',
        judul: 'Bedah Video YouTube (Gemini API)',
        subjudul: 'Ringkas, bedah tutorial, & simpan catatan video YouTube resmi',
        aksi: () => void navigate('/youtube'),
      },
      {
        id: 'page-tugas',
        grup: 'Halaman',
        judul: 'Papan Tugas & Fokus Harian',
        subjudul: 'Kelola daftar tugas harian & proyek yang ikut dibaca AI',
        aksi: () => void navigate('/tugas'),
      },
      {
        id: 'page-berkas',
        grup: 'Halaman',
        judul: 'Galeri Berkas & Hasil Kerja',
        subjudul: 'Cari, pratinjau, & unduh dokumen, gambar, dan laporan agen',
        aksi: () => void navigate('/berkas'),
      },
      {
        id: 'page-otomatisasi',
        grup: 'Halaman',
        judul: 'Pusat Otomatisasi & Jadwal',
        subjudul: 'Pantau Pindai Freelance, Auto-Distill, Cek Bid, dan VPS',
        aksi: () => void navigate('/otomatisasi'),
      },
      {
        id: 'page-scheduled',
        grup: 'Halaman',
        judul: 'Tugas Terjadwal',
        subjudul: 'Lihat dan atur jadwal cron agen Sorbit',
        aksi: () => void navigate('/scheduled'),
      },
      {
        id: 'page-system',
        grup: 'Halaman',
        judul: 'Pengaturan Sistem & Notifikasi',
        subjudul: 'Status VPS, cadangan data, dan notifikasi proaktif',
        aksi: () => void navigate('/settings/system'),
      },
      {
        id: 'page-peramban',
        grup: 'Halaman',
        judul: 'Peramban Sorbit (Chromium)',
        subjudul: 'Buka sesi browser login di tab baru',
        aksi: () => {
          window.open('/peramban/', '_blank', 'noopener,noreferrer');
        },
      },
    ],
    [navigate]
  );

  const results = useMemo<JumpResult[]>(() => {
    const q = query.trim().toLowerCase();
    const list: JumpResult[] = [];

    // 1. Pages
    const matchedPages = q
      ? staticPages.filter(
          (p) => p.judul.toLowerCase().includes(q) || (p.subjudul ?? '').toLowerCase().includes(q)
        )
      : staticPages.slice(0, 4);
    list.push(...matchedPages);

    // 2. Conversations
    const matchedConvs = conversations
      .filter((c) => {
        if (!q) return true;
        const name = (c.name || '').toLowerCase();
        const ws = ((c.extra as { workspace?: string } | undefined)?.workspace || '').toLowerCase();
        return name.includes(q) || ws.includes(q);
      })
      .slice(0, 6);

    for (const conv of matchedConvs) {
      const ws = (conv.extra as { workspace?: string } | undefined)?.workspace;
      list.push({
        id: `conv-${conv.id}`,
        grup: 'Percakapan',
        judul: conv.name || 'Percakapan tanpa judul',
        subjudul: ws ? ws.split('/').slice(-2).join('/') : undefined,
        aksi: () => void navigate(`/conversation/${conv.id}`),
      });
    }

    // 3. Notes & Memory
    if (q) {
      for (const note of searchNotes) {
        list.push({
          id: `note-${note.path}`,
          grup: 'Catatan & Memori',
          judul: note.nama || note.path,
          subjudul: note.cuplikan || note.path,
          aksi: () => void navigate(`/catatan?path=${encodeURIComponent(note.path)}`),
        });
      }
    } else {
      for (const note of recentNotes.slice(0, 4)) {
        list.push({
          id: `recent-note-${note.path}`,
          grup: 'Catatan & Memori',
          judul: note.nama || note.path,
          subjudul: note.path,
          aksi: () => void navigate(`/catatan?path=${encodeURIComponent(note.path)}`),
        });
      }
    }

    return list;
  }, [conversations, navigate, query, recentNotes, searchNotes, staticPages]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, results.length]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (results.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = results[activeIndex];
      if (chosen) tutupDanJalan(chosen.aksi);
    }
  };

  return (
    <Modal
      visible={visible}
      onCancel={() => setVisible(false)}
      footer={null}
      closable={false}
      unmountOnExit
      alignCenter={false}
      style={{ top: '10vh', width: 'min(560px, 92vw)', padding: 0 }}
      className='sorbit-quick-jump-modal'
    >
      <div className='flex flex-col gap-10px' onKeyDown={handleKeyDown}>
        <div className='flex items-center gap-8px'>
          <Input
            ref={(el) => {
              inputRef.current = el as unknown as { focus?: () => void } | null;
            }}
            prefix={<Search theme='outline' size='16' fill='currentColor' />}
            placeholder='Lompat cepat ke percakapan, catatan memori, atau halaman Sorbit...'
            value={query}
            onChange={(val) => setQuery(val)}
            allowClear
            size='large'
          />
        </div>

        <div className='max-h-56vh overflow-y-auto flex flex-col gap-4px'>
          {results.length === 0 ? (
            <div className='py-24px text-center text-13px text-t-secondary'>
              {loadingNotes ? 'Mencari di catatan & percakapan...' : 'Tidak ada hasil yang cocok.'}
            </div>
          ) : (
            results.map((item, idx) => {
              const active = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type='button'
                  className='w-full text-left px-10px py-9px rd-8px border-none cursor-pointer flex items-start gap-10px transition-colors'
                  style={{
                    background: active ? 'var(--color-fill-3)' : 'transparent',
                    color: 'var(--text-primary)',
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => tutupDanJalan(item.aksi)}
                >
                  <span className='mt-2px shrink-0'>{renderGroupIcon(item.grup)}</span>
                  <div className='min-w-0 flex-1'>
                    <div className='flex items-center justify-between gap-8px'>
                      <span className='text-13px font-500 truncate'>{item.judul}</span>
                      <span className='text-10px text-t-secondary shrink-0 px-6px py-1px rd-999px bg-fill-2'>
                        {item.grup}
                      </span>
                    </div>
                    {item.subjudul && (
                      <div className='text-11px text-t-secondary truncate mt-2px'>{item.subjudul}</div>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className='pt-6px border-t border-solid border-[var(--color-border-1)] flex items-center justify-between text-11px text-t-secondary'>
          <span>Ketuk hasil untuk langsung lompat</span>
          <span>Pintasan: Ctrl+K</span>
        </div>
      </div>
    </Modal>
  );
};

export default QuickJumpModal;

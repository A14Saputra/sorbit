import MarkdownView from '@renderer/components/Markdown';
import { Button, Input, Message, Spin } from '@arco-design/web-react';
import {
  CheckOne,
  Copy,
  Delete,
  Key,
  LinkOne,
  MessageOne,
  Notebook,
  PlayTwo,
  Refresh,
  Send,
} from '@icon-park/react';
import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

type YoutubeMode = 'tutorial' | 'ringkas' | 'transkrip' | 'tanya';

interface YoutubeModelOption {
  id: string;
  label: string;
  cepat: boolean;
}

interface YoutubeStatusResponse {
  ok: boolean;
  siap: boolean;
  sumber: 'provider' | 'env' | 'none';
  maskedKey: string;
  perluSimpanUlang: boolean;
  models: YoutubeModelOption[];
  jumlahRiwayat: number;
}

interface YoutubeVideoInfo {
  videoId: string;
  canonicalUrl: string;
  title: string;
  authorName: string;
  authorUrl: string;
  thumbnailUrl: string;
}

interface YoutubeHistoryEntry {
  id: string;
  videoId: string;
  canonicalUrl: string;
  title: string;
  authorName: string;
  thumbnailUrl: string;
  mode: YoutubeMode;
  pertanyaan: string;
  model: string;
  hasil: string;
  createdAt: number;
}

const MODE_OPTIONS: Array<{ id: YoutubeMode; label: string; desc: string }> = [
  { id: 'tutorial', label: 'Bedah Tutorial & Alat', desc: 'Alat, URL, kode, & langkah praktis' },
  { id: 'ringkas', label: 'Ringkas Lengkap', desc: 'Inti utama & poin kunci ber-timestamp' },
  { id: 'transkrip', label: 'Transkrip Bab', desc: 'Catatan kronologis dari awal sampai akhir' },
  { id: 'tanya', label: 'Tanya Bebas', desc: 'Tanyakan hal spesifik tentang isi video' },
];

const formatWaktu = (ms: number): string => {
  try {
    return new Date(ms).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
};

const YoutubePage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [status, setStatus] = useState<YoutubeStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [showKeyPanel, setShowKeyPanel] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);

  const [urlInput, setUrlInput] = useState('');
  const [videoInfo, setVideoInfo] = useState<YoutubeVideoInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);

  const [mode, setMode] = useState<YoutubeMode>('tutorial');
  const [model, setModel] = useState('gemini-2.5-flash');
  const [pertanyaan, setPertanyaan] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [savingNote, setSavingNote] = useState(false);

  const [activeResult, setActiveResult] = useState<YoutubeHistoryEntry | null>(null);
  const [dariCache, setDariCache] = useState(false);
  const [riwayat, setRiwayat] = useState<YoutubeHistoryEntry[]>([]);

  const muatAwal = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const [stRes, rwRes] = await Promise.all([
        fetch('/youtube-api/status', { cache: 'no-store' }),
        fetch('/youtube-api/riwayat', { cache: 'no-store' }),
      ]);
      if (stRes.ok) {
        const stJson = (await stRes.json()) as YoutubeStatusResponse;
        setStatus(stJson);
        if (!stJson.siap) setShowKeyPanel(true);
      }
      if (rwRes.ok) {
        const rwJson = (await rwRes.json()) as { riwayat?: YoutubeHistoryEntry[] };
        if (Array.isArray(rwJson.riwayat)) setRiwayat(rwJson.riwayat);
      }
    } catch {
      Message.error('Gagal memuat status layanan Bedah YouTube.');
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void muatAwal();
  }, [muatAwal]);

  // Dukung prefill URL via location.state atau query ?url=...
  useEffect(() => {
    const st = location.state as { url?: string } | null;
    const qsUrl = new URLSearchParams(location.search).get('url');
    const prefill = (st?.url || qsUrl || '').trim();
    if (prefill) {
      setUrlInput(prefill);
    }
  }, [location.search, location.state]);

  // Ambil metadata oEmbed otomatis saat URL YouTube terlihat valid
  useEffect(() => {
    const trimmed = urlInput.trim();
    if (!/(?:youtube\.com|youtu\.be)/i.test(trimmed)) {
      setVideoInfo(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoadingInfo(true);
      void fetch(`/youtube-api/info?url=${encodeURIComponent(trimmed)}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((json: { ok?: boolean; info?: YoutubeVideoInfo } | null) => {
          if (!cancelled) {
            setVideoInfo(json?.ok && json.info ? json.info : null);
          }
        })
        .catch(() => {
          if (!cancelled) setVideoInfo(null);
        })
        .finally(() => {
          if (!cancelled) setLoadingInfo(false);
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [urlInput]);

  const handleSimpanKunci = async () => {
    const clean = apiKeyInput.trim();
    if (!clean) {
      Message.warning('Tempel kunci API Gemini terlebih dahulu.');
      return;
    }
    setSavingKey(true);
    try {
      const res = await fetch('/youtube-api/kunci', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ apiKey: clean }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; maskedKey?: string };
      if (!res.ok || !json.ok) {
        Message.error(json.error || 'Gagal memverifikasi kunci Gemini.');
        return;
      }
      setApiKeyInput('');
      setShowKeyPanel(false);
      Message.success(`Kunci Gemini (${json.maskedKey || 'aktif'}) terverifikasi & tersimpan terenkripsi!`);
      await muatAwal();
    } catch {
      Message.error('Gagal menghubungi server untuk menyimpan kunci.');
    } finally {
      setSavingKey(false);
    }
  };

  const handleTempelClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text?.trim()) {
        setUrlInput(text.trim());
        Message.success('Tautan ditempel dari papan klip.');
      } else {
        Message.info('Papan klip kosong.');
      }
    } catch {
      Message.warning('Izin baca papan klip ditolak — silakan tempel manual di kotak URL.');
    }
  };

  const handleAnalisis = async (paksaSegar = false) => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      Message.warning('Masukkan tautan video YouTube terlebih dahulu.');
      return;
    }
    if (mode === 'tanya' && !pertanyaan.trim()) {
      Message.warning('Tulis pertanyaan yang ingin Bos tanyakan tentang video ini.');
      return;
    }
    setAnalyzing(true);
    try {
      const res = await fetch('/youtube-api/analisis', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          url: trimmed,
          mode,
          pertanyaan: pertanyaan.trim(),
          model,
          paksaSegar,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        entry?: YoutubeHistoryEntry;
        dariCache?: boolean;
      };
      if (!res.ok || !json.ok || !json.entry) {
        Message.error(json.error || 'Gagal menganalisis video YouTube.');
        if (json.error?.toLowerCase().includes('kunci')) {
          setShowKeyPanel(true);
        }
        return;
      }
      setActiveResult(json.entry);
      setDariCache(Boolean(json.dariCache));
      Message.success(json.dariCache ? 'Hasil diambil instan dari riwayat tersimpan.' : 'Analisis video selesai!');
      const rwRes = await fetch('/youtube-api/riwayat', { cache: 'no-store' });
      if (rwRes.ok) {
        const rwJson = (await rwRes.json()) as { riwayat?: YoutubeHistoryEntry[] };
        if (Array.isArray(rwJson.riwayat)) setRiwayat(rwJson.riwayat);
      }
    } catch {
      Message.error('Koneksi terputus saat menunggu Gemini menganalisis video.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSalinHasil = async () => {
    if (!activeResult) return;
    try {
      await navigator.clipboard.writeText(activeResult.hasil);
      Message.success('Hasil analisis disalin ke papan klip.');
    } catch {
      Message.error('Gagal menyalin teks.');
    }
  };

  const handleSimpanCatatan = async () => {
    if (!activeResult) return;
    setSavingNote(true);
    try {
      const res = await fetch('/youtube-api/simpan-catatan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: activeResult.title,
          authorName: activeResult.authorName,
          canonicalUrl: activeResult.canonicalUrl,
          mode: activeResult.mode,
          model: activeResult.model,
          hasil: activeResult.hasil,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; pathRelatif?: string; error?: string };
      if (!res.ok || !json.ok) {
        Message.error(json.error || 'Gagal menyimpan ke Catatan.');
        return;
      }
      Message.success(`Tersimpan ke Catatan: ${json.pathRelatif}`);
    } catch {
      Message.error('Gagal menyimpan ke Catatan.');
    } finally {
      setSavingNote(false);
    }
  };

  const handleDiskusiChat = () => {
    if (!activeResult) return;
    const prefill = [
      `Saya baru membedah video YouTube ini: **${activeResult.title}** (${activeResult.canonicalUrl})`,
      '',
      'Ringkasan hasil bedah:',
      activeResult.hasil.slice(0, 2600),
      '',
      'Menurutmu bagian mana yang paling bagus untuk kita terapkan?',
    ].join('\n');
    void navigate('/guid', { state: { prefillPrompt: prefill } });
  };

  const handleHapusRiwayat = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const res = await fetch(`/youtube-api/riwayat/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok) {
        setRiwayat((prev) => prev.filter((item) => item.id !== id));
        if (activeResult?.id === id) setActiveResult(null);
      }
    } catch {
      Message.error('Gagal menghapus riwayat.');
    }
  };

  return (
    <div className='h-full overflow-y-auto px-14px sm:px-24px py-18px pb-32px'>
      <div className='max-w-880px mx-auto flex flex-col gap-14px'>
        {/* Header */}
        <div className='flex flex-wrap items-center justify-between gap-10px'>
          <div className='flex items-center gap-10px min-w-0'>
            <div
              className='size-38px rd-11px flex items-center justify-center shrink-0'
              style={{
                background: 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.22))',
                border: '1px solid var(--sorbit-accent-border, rgba(139, 92, 246, 0.42))',
                color: 'var(--sorbit-accent-text, #c4b5fd)',
              }}
            >
              <PlayTwo theme='outline' size='20' fill='currentColor' />
            </div>
            <div className='min-w-0'>
              <h1 className='text-19px sm:text-21px font-700 text-t-primary m-0 leading-tight'>
                Bedah Video YouTube
              </h1>
              <p className='text-12px text-t-secondary m-0 mt-2px'>
                Analisis resmi via Google Gemini API · tonton layar, dengar audio, bebas blokir VPS
              </p>
            </div>
          </div>

          <button
            type='button'
            onClick={() => setShowKeyPanel((prev) => !prev)}
            className='h-34px px-12px rd-999px border border-solid cursor-pointer flex items-center gap-6px text-12px font-600 transition-colors'
            style={{
              background: status?.siap ? 'rgba(16, 185, 129, 0.14)' : 'rgba(245, 158, 11, 0.16)',
              borderColor: status?.siap ? 'rgba(16, 185, 129, 0.4)' : 'rgba(245, 158, 11, 0.45)',
              color: status?.siap ? '#6ee7b7' : '#fcd34d',
            }}
          >
            <Key theme='outline' size='14' fill='currentColor' />
            {loadingStatus
              ? 'Memeriksa...'
              : status?.siap
                ? `Gemini Aktif (${status.maskedKey})`
                : 'Atur Kunci Gemini'}
          </button>
        </div>

        {/* Kartu Pengaturan Kunci API Gemini */}
        {showKeyPanel && (
          <div
            className='p-14px sm:p-16px rd-14px border border-solid flex flex-col gap-10px'
            style={{
              background: 'var(--dialog-fill-0, rgba(14, 19, 38, 0.85))',
              borderColor: status?.siap
                ? 'var(--color-border-2)'
                : 'rgba(245, 158, 11, 0.42)',
            }}
          >
            <div className='flex items-start justify-between gap-8px'>
              <div>
                <div className='text-14px font-600 text-t-primary'>
                  {status?.perluSimpanUlang
                    ? 'Simpan Ulang Kunci Gemini 1x (Format Enkripsi Baru)'
                    : 'Hubungkan Kunci API Gratis Google AI Studio'}
                </div>
                <p className='text-12px text-t-secondary m-0 mt-4px leading-relaxed'>
                  Ambil kunci gratis di{' '}
                  <a
                    href='https://aistudio.google.com/apikey'
                    target='_blank'
                    rel='noreferrer'
                    style={{ color: 'var(--sorbit-accent-text, #c4b5fd)' }}
                  >
                    aistudio.google.com/apikey ↗
                  </a>{' '}
                  lalu tempel di bawah. Kunci diverifikasi ke Google & disimpan terenkripsi AES-256-GCM di{' '}
                  <code>sorbit.db</code>.
                </p>
              </div>
              {status?.siap && (
                <button
                  type='button'
                  onClick={() => setShowKeyPanel(false)}
                  className='text-12px text-t-secondary bg-transparent border-none cursor-pointer'
                >
                  Tutup
                </button>
              )}
            </div>
            <div className='flex flex-col sm:flex-row gap-8px'>
              <Input.Password
                value={apiKeyInput}
                onChange={setApiKeyInput}
                placeholder='AIzaSy... (tempel kunci Google AI Studio)'
                onPressEnter={() => void handleSimpanKunci()}
                className='flex-1'
              />
              <Button
                type='primary'
                loading={savingKey}
                onClick={() => void handleSimpanKunci()}
                className='shrink-0'
              >
                Verifikasi & Simpan
              </Button>
            </div>
          </div>
        )}

        {/* Kartu Input URL & Pilihan Mode */}
        <div
          className='p-14px sm:p-18px rd-16px border border-solid flex flex-col gap-12px'
          style={{
            background: 'var(--dialog-fill-0, rgba(14, 19, 38, 0.82))',
            borderColor: 'var(--color-border-2)',
          }}
        >
          <div className='flex flex-col sm:flex-row gap-8px'>
            <Input
              prefix={<LinkOne theme='outline' size='15' />}
              value={urlInput}
              onChange={setUrlInput}
              placeholder='Tempel link YouTube (https://youtu.be/... atau youtube.com/watch?v=...)'
              allowClear
              onPressEnter={() => void handleAnalisis(false)}
              className='flex-1'
            />
            <Button onClick={() => void handleTempelClipboard()} className='shrink-0'>
              Tempel
            </Button>
          </div>

          {/* Pratinjau oEmbed */}
          {(loadingInfo || videoInfo) && (
            <div
              className='p-10px rd-12px border border-solid flex items-center gap-12px'
              style={{
                background: 'var(--color-fill-2)',
                borderColor: 'var(--color-border-2)',
              }}
            >
              {loadingInfo ? (
                <div className='flex items-center gap-8px text-12px text-t-secondary py-6px'>
                  <Spin size={14} /> Memuat info video YouTube...
                </div>
              ) : (
                videoInfo && (
                  <>
                    <img
                      src={videoInfo.thumbnailUrl}
                      alt={videoInfo.title}
                      className='w-104px sm:w-128px aspect-video object-cover rd-8px shrink-0 bg-black/40'
                    />
                    <div className='min-w-0 flex-1'>
                      <div className='text-13px sm:text-14px font-600 text-t-primary line-clamp-2'>
                        {videoInfo.title}
                      </div>
                      <div className='text-12px text-t-secondary mt-3px truncate'>{videoInfo.authorName}</div>
                    </div>
                  </>
                )
              )}
            </div>
          )}

          {/* 4 Mode Analisis */}
          <div className='grid grid-cols-2 sm:grid-cols-4 gap-8px'>
            {MODE_OPTIONS.map((opt) => {
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type='button'
                  onClick={() => setMode(opt.id)}
                  className='p-10px rd-10px border border-solid text-left cursor-pointer transition-colors flex flex-col gap-3px'
                  style={{
                    background: active
                      ? 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.2))'
                      : 'var(--color-fill-2)',
                    borderColor: active
                      ? 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.48))'
                      : 'var(--color-border-2)',
                  }}
                >
                  <span
                    className='text-12px font-600 leading-tight'
                    style={{ color: active ? 'var(--sorbit-accent-text, #ddd6fe)' : 'var(--color-text-1)' }}
                  >
                    {opt.label}
                  </span>
                  <span className='text-11px text-t-secondary leading-snug'>{opt.desc}</span>
                </button>
              );
            })}
          </div>

          {/* Pertanyaan Tambahan & Model */}
          <div className='flex flex-col sm:flex-row gap-8px'>
            <Input
              value={pertanyaan}
              onChange={setPertanyaan}
              placeholder={
                mode === 'tanya'
                  ? 'Tulis pertanyaanmu tentang video ini...'
                  : 'Fokus tambahan (opsional, mis. "cek apakah bisa dipasang di Sorbit")'
              }
              onPressEnter={() => void handleAnalisis(false)}
              className='flex-1'
            />
            <select
              aria-label='Pilih model Gemini'
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className='h-34px px-10px rd-8px border border-solid text-12px shrink-0 cursor-pointer'
              style={{
                background: 'var(--color-fill-2)',
                borderColor: 'var(--color-border-2)',
                color: 'var(--color-text-1)',
              }}
            >
              {(status?.models || [
                { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Cepat & Gratis)', cepat: true },
                { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Analisis Mendalam)', cepat: false },
              ]).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          {/* Tombol Aksi Utama */}
          <div className='flex flex-wrap items-center gap-8px'>
            <Button
              type='primary'
              loading={analyzing}
              disabled={!urlInput.trim()}
              onClick={() => void handleAnalisis(false)}
              icon={<Send theme='outline' size='14' />}
              className='h-38px px-18px rd-10px font-600'
            >
              {analyzing ? 'Gemini sedang menonton video...' : 'Analisis Video'}
            </Button>
            {activeResult && urlInput.trim() && (
              <Button
                disabled={analyzing}
                onClick={() => void handleAnalisis(true)}
                icon={<Refresh theme='outline' size='14' />}
                className='h-38px rd-10px'
              >
                Analisis Ulang Segar
              </Button>
            )}
          </div>
        </div>

        {/* Panel Hasil Analisis */}
        {activeResult && (
          <div
            className='p-14px sm:p-18px rd-16px border border-solid flex flex-col gap-12px'
            style={{
              background: 'var(--dialog-fill-0, rgba(14, 19, 38, 0.86))',
              borderColor: 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.35))',
            }}
          >
            <div className='flex flex-wrap items-start justify-between gap-10px pb-10px border-b border-b-solid border-border-2'>
              <div className='min-w-0 flex-1'>
                <div className='text-15px font-700 text-t-primary leading-snug'>{activeResult.title}</div>
                <div className='text-12px text-t-secondary mt-3px flex flex-wrap items-center gap-6px'>
                  <span>{activeResult.authorName}</span>
                  <span>·</span>
                  <span>{activeResult.model}</span>
                  {dariCache && (
                    <span className='px-6px py-1px rd-999px bg-emerald-500/15 text-emerald-300 text-11px flex items-center gap-3px'>
                      <CheckOne theme='outline' size='11' /> Cache hemat kuota
                    </span>
                  )}
                </div>
              </div>
              <div className='flex flex-wrap items-center gap-6px'>
                <Button size='small' icon={<Copy theme='outline' size='13' />} onClick={() => void handleSalinHasil()}>
                  Salin
                </Button>
                <Button
                  size='small'
                  loading={savingNote}
                  icon={<Notebook theme='outline' size='13' />}
                  onClick={() => void handleSimpanCatatan()}
                >
                  Simpan ke Catatan
                </Button>
                <Button
                  size='small'
                  type='primary'
                  icon={<MessageOne theme='outline' size='13' />}
                  onClick={handleDiskusiChat}
                >
                  Diskusi di Chat
                </Button>
              </div>
            </div>

            <div className='text-14px leading-relaxed text-t-primary overflow-x-auto'>
              <MarkdownView>{activeResult.hasil}</MarkdownView>
            </div>
          </div>
        )}

        {/* Riwayat Video */}
        {riwayat.length > 0 && (
          <div className='flex flex-col gap-8px'>
            <div className='text-12px font-700 uppercase tracking-wider text-t-secondary px-4px'>
              Riwayat Video ({riwayat.length})
            </div>
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-8px'>
              {riwayat.map((item) => (
                <div
                  key={item.id}
                  role='button'
                  tabIndex={0}
                  onClick={() => {
                    setUrlInput(item.canonicalUrl);
                    setMode(item.mode);
                    setModel(item.model);
                    setPertanyaan(item.pertanyaan);
                    setActiveResult(item);
                    setDariCache(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveResult(item);
                      setDariCache(true);
                    }
                  }}
                  className='p-10px rd-12px border border-solid flex items-center gap-10px cursor-pointer transition-colors hover:bg-fill-3'
                  style={{
                    background:
                      activeResult?.id === item.id
                        ? 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.16))'
                        : 'var(--color-fill-2)',
                    borderColor:
                      activeResult?.id === item.id
                        ? 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.42))'
                        : 'var(--color-border-2)',
                  }}
                >
                  <img
                    src={item.thumbnailUrl}
                    alt={item.title}
                    className='w-76px aspect-video object-cover rd-6px shrink-0 bg-black/40'
                  />
                  <div className='min-w-0 flex-1'>
                    <div className='text-13px font-600 text-t-primary truncate'>{item.title}</div>
                    <div className='text-11px text-t-secondary mt-2px truncate'>
                      {item.authorName} · {item.mode} · {formatWaktu(item.createdAt)}
                    </div>
                  </div>
                  <button
                    type='button'
                    aria-label='Hapus riwayat'
                    onClick={(e) => void handleHapusRiwayat(item.id, e)}
                    className='size-28px rd-6px border-none bg-transparent text-t-secondary hover:text-red-400 hover:bg-red-500/10 flex items-center justify-center cursor-pointer shrink-0'
                  >
                    <Delete theme='outline' size='14' />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default YoutubePage;

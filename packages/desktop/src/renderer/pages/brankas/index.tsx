/**
 * Brankas Sorbit v3 — halaman native penyimpanan rahasia terenkripsi AES-256-GCM.
 * Menggantikan iframe ekstensi lama dengan UI Refined Cosmic Glass ramah HP:
 * - Auto-lock 15 menit dengan hitung mundur & kunci menyeluruh (UI + agen)
 * - Pencarian instan, 5 tab (Semua, Login, Kartu, Kunci & API, Kontak), & pin Favorit
 * - Salin 1-ketuk (auto-bersih clipboard 30 detik), Intip (auto-tutup 15 detik),
 *   Izinkan Bayar / Pakai API 5 Menit, Generator Sandi, Audit Log, & Cadangan Terenkripsi.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dropdown, Input, Menu, Message, Modal } from '@arco-design/web-react';
import {
  CloseSmall,
  Copy,
  Delete,
  Editor,
  Lightning,
  Lock,
  MoreOne,
  Plus,
  PreviewCloseOne,
  PreviewOpen,
  Search,
  Shield,
  Star,
} from '@icon-park/react';
import {
  ModalAuditDanKeamanan,
  ModalEntriBrankas,
  ModalFormAman,
  ModalGantiFrasa,
} from './BrankasModals';
import {
  buildItemSubtitle,
  filterBrankasItems,
  formatCountdown,
  LABEL_JENIS,
  primaryAgentRef,
  type BrankasFilterTab,
  type BrankasItemPenuh,
  type BrankasItemRingkas,
  type BrankasJenis,
  type BrankasStatus,
} from './brankasUtils';

const API_BASE = '/brankas-api';
const SESSION_KEY = 'sorbit.brankas.tiket';
const CLIPBOARD_CLEAR_SEC = 30;
const PEEK_TIMEOUT_SEC = 15;

const KIND_STYLE: Record<BrankasJenis, { bg: string; border: string; text: string }> = {
  login: { bg: 'rgba(56, 189, 248, 0.14)', border: 'rgba(56, 189, 248, 0.34)', text: '#7dd3fc' },
  kunci: { bg: 'rgba(167, 139, 250, 0.16)', border: 'rgba(167, 139, 250, 0.38)', text: '#ddd6fe' },
  kartu: { bg: 'rgba(245, 158, 11, 0.15)', border: 'rgba(245, 158, 11, 0.36)', text: '#fde68a' },
  kontak: { bg: 'rgba(52, 211, 153, 0.14)', border: 'rgba(52, 211, 153, 0.34)', text: '#6ee7b7' },
};

const BrankasPage: React.FC = () => {
  const [tiket, setTiket] = useState<string>(() => {
    try {
      return sessionStorage.getItem(SESSION_KEY) || '';
    } catch {
      return '';
    }
  });
  const [status, setStatus] = useState<BrankasStatus | null>(null);
  const [items, setItems] = useState<BrankasItemRingkas[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<BrankasFilterTab>('semua');
  const [cari, setCari] = useState('');

  // Layar kunci / buat baru
  const [frasa, setFrasa] = useState('');
  const [konfirmasiBaru, setKonfirmasiBaru] = useState('');
  const [bukaSibuk, setBukaSibuk] = useState(false);
  const [pesanBuka, setPesanBuka] = useState('');

  // Timer sesi, intip rahasia, clipboard auto-clear, & izin 5 menit
  const [sisaDetik, setSisaDetik] = useState(0);
  const [intipItem, setIntipItem] = useState<{ item: BrankasItemPenuh; sisa: number } | null>(null);
  const [clipboardTimer, setClipboardTimer] = useState<{ label: string; sisa: number } | null>(null);
  const [izinAktif, setIzinAktif] = useState<Record<string, number>>({});

  // Modal
  const [modalEntri, setModalEntri] = useState(false);
  const [editingItem, setEditingItem] = useState<BrankasItemPenuh | null>(null);
  const [modalAudit, setModalAudit] = useState(false);
  const [modalFormAman, setModalFormAman] = useState(false);
  const [modalGantiFrasa, setModalGantiFrasa] = useState(false);

  const tiketRef = useRef(tiket);
  tiketRef.current = tiket;

  const kunciLokal = useCallback(() => {
    setTiket('');
    tiketRef.current = '';
    setItems([]);
    setSisaDetik(0);
    setIntipItem(null);
    setIzinAktif({});
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // Abaikan
    }
  }, []);

  const callApi = useCallback(
    async <T = Record<string, unknown>>(jalur: string, opsi?: RequestInit): Promise<T> => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (opsi?.headers) {
        Object.assign(headers, opsi.headers);
      }
      if (tiketRef.current) {
        headers['X-Brankas-Tiket'] = tiketRef.current;
      }
      const res = await fetch(`${API_BASE}${jalur}`, {
        cache: 'no-store',
        ...opsi,
        headers,
      });
      let data: unknown = {};
      try {
        data = await res.json();
      } catch {
        data = { ok: false, pesan: 'Respons layanan Brankas tidak terbaca.' };
      }
      if (res.status === 401 && jalur !== '/status') {
        kunciLokal();
      }
      return data as T;
    },
    [kunciLokal]
  );

  const muatSemua = useCallback(async () => {
    setLoading(true);
    try {
      const st = await callApi<BrankasStatus>('/status');
      setStatus(st);
      if (!st.ada) {
        kunciLokal();
        return;
      }
      if (tiketRef.current && st.sesi_sah !== false) {
        if (typeof st.sisa_detik === 'number') setSisaDetik(st.sisa_detik);
        const list = await callApi<{ ok?: boolean; items?: BrankasItemRingkas[] }>('/items');
        if (list.ok && Array.isArray(list.items)) {
          setItems(list.items);
        } else {
          kunciLokal();
        }
      } else if (tiketRef.current && st.sesi_sah === false) {
        kunciLokal();
      }
    } catch {
      Message.error('Layanan Brankas sedang tidak dapat dijangkau.');
    } finally {
      setLoading(false);
    }
  }, [callApi, kunciLokal]);

  useEffect(() => {
    void muatSemua();
  }, [muatSemua]);

  // Hitung mundur 1 detik untuk auto-lock, intip 15 detik, clipboard 30 detik, & izin 5 menit
  useEffect(() => {
    const id = window.setInterval(() => {
      setSisaDetik((prev) => {
        if (prev <= 0) return 0;
        if (prev === 1) {
          kunciLokal();
          Message.info('Sesi Brankas terkunci otomatis setelah 15 menit.');
          return 0;
        }
        return prev - 1;
      });
      setIntipItem((prev) => {
        if (!prev) return null;
        if (prev.sisa <= 1) return null;
        return { ...prev, sisa: prev.sisa - 1 };
      });
      setClipboardTimer((prev) => {
        if (!prev) return null;
        if (prev.sisa <= 1) {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText('').catch(() => {});
          }
          return null;
        }
        return { ...prev, sisa: prev.sisa - 1 };
      });
      setIzinAktif((prev) => {
        const entries = Object.entries(prev);
        if (entries.length === 0) return prev;
        const next: Record<string, number> = {};
        for (const [k, v] of entries) {
          if (v > 1) next[k] = v - 1;
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [kunciLokal]);

  const handleBukaAtauBuat = async () => {
    setPesanBuka('');
    if (!frasa) {
      setPesanBuka('Masukkan frasa sandi master terlebih dahulu.');
      return;
    }
    const modeBuat = status ? !status.ada : false;
    if (modeBuat) {
      if (frasa.length < 8) {
        setPesanBuka('Frasa sandi minimal 8 karakter.');
        return;
      }
      if (frasa !== konfirmasiBaru) {
        setPesanBuka('Konfirmasi frasa sandi tidak cocok.');
        return;
      }
    }
    setBukaSibuk(true);
    try {
      const res = await callApi<{ ok?: boolean; tiket?: string; sisa_detik?: number; pesan?: string }>(
        modeBuat ? '/init' : '/unlock',
        {
          method: 'POST',
          body: JSON.stringify({ frasa }),
        }
      );
      if (!res.ok || !res.tiket) {
        setPesanBuka(res.pesan || 'Gagal membuka Brankas.');
        return;
      }
      tiketRef.current = res.tiket;
      setTiket(res.tiket);
      setSisaDetik(res.sisa_detik || (status?.sesi_menit || 15) * 60);
      setFrasa('');
      setKonfirmasiBaru('');
      try {
        sessionStorage.setItem(SESSION_KEY, res.tiket);
      } catch {
        // Abaikan
      }
      Message.success(modeBuat ? 'Brankas baru berhasil dibuat.' : 'Brankas terbuka.');
      await muatSemua();
    } finally {
      setBukaSibuk(false);
    }
  };

  const handleKunci = async () => {
    await callApi('/lock', { method: 'POST', body: '{}' }).catch(() => {});
    kunciLokal();
    Message.success('Brankas dikunci menyeluruh (sesi UI & agen dicabut).');
    void muatSemua();
  };

  const salinRahasia = async (itemId: string, bidang: keyof BrankasItemPenuh, labelSalin: string, adalahRahasia = true) => {
    const res = await callApi<{ ok?: boolean; item?: BrankasItemPenuh; pesan?: string }>(`/items/${itemId}`);
    if (!res.ok || !res.item) {
      Message.error(res.pesan || 'Gagal mengambil data entri.');
      return;
    }
    const val = String(res.item[bidang] ?? '');
    if (!val) {
      Message.warning(`${labelSalin} masih kosong.`);
      return;
    }
    try {
      await navigator.clipboard.writeText(val);
      setSisaDetik((status?.sesi_menit || 15) * 60);
      if (adalahRahasia) {
        setClipboardTimer({ label: labelSalin, sisa: CLIPBOARD_CLEAR_SEC });
      } else {
        Message.success(`${labelSalin} disalin.`);
      }
    } catch {
      Message.error('Gagal menyalin ke clipboard.');
    }
  };

  const handleIntip = async (itemId: string) => {
    if (intipItem?.item.id === itemId) {
      setIntipItem(null);
      return;
    }
    const res = await callApi<{ ok?: boolean; item?: BrankasItemPenuh; pesan?: string }>(`/items/${itemId}`);
    if (!res.ok || !res.item) {
      Message.error(res.pesan || 'Gagal memuat detail entri.');
      return;
    }
    setSisaDetik((status?.sesi_menit || 15) * 60);
    setIntipItem({ item: res.item, sisa: PEEK_TIMEOUT_SEC });
  };

  const handleToggleFavorit = async (item: BrankasItemRingkas) => {
    const res = await callApi<{ ok?: boolean; favorit?: boolean }>('/favorit', {
      method: 'POST',
      body: JSON.stringify({ id: item.id, favorit: !item.favorit }),
    });
    if (res.ok) {
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, favorit: Boolean(res.favorit) } : it)));
    }
  };

  const handleUbah = async (itemId: string) => {
    const res = await callApi<{ ok?: boolean; item?: BrankasItemPenuh; pesan?: string }>(`/items/${itemId}`);
    if (!res.ok || !res.item) {
      Message.error(res.pesan || 'Gagal membaca entri.');
      return;
    }
    setEditingItem(res.item);
    setModalEntri(true);
  };

  const handleHapus = (item: BrankasItemRingkas) => {
    Modal.confirm({
      title: `Hapus "${item.nama}"?`,
      content: 'Entri ini akan dihapus permanen dari Brankas terenkripsi.',
      okText: 'Hapus',
      cancelText: 'Batal',
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        const res = await callApi<{ ok?: boolean; pesan?: string }>('/items/hapus', {
          method: 'POST',
          body: JSON.stringify({ id: item.id }),
        });
        if (!res.ok) {
          Message.error(res.pesan || 'Gagal menghapus entri.');
          return;
        }
        if (intipItem?.item.id === item.id) setIntipItem(null);
        Message.success('Entri dihapus.');
        await muatSemua();
      },
    });
  };

  const handleBeriIzin = async (item: BrankasItemRingkas) => {
    const res = await callApi<{ ok?: boolean; menit?: number; pesan?: string }>('/kartu/izin', {
      method: 'POST',
      body: JSON.stringify({ id: item.id }),
    });
    if (!res.ok) {
      Message.error(res.pesan || 'Gagal memberikan izin sementara.');
      return;
    }
    const menit = res.menit || 5;
    setIzinAktif((prev) => ({ ...prev, [item.id]: menit * 60 }));
    Message.success(
      item.jenis === 'kartu'
        ? `Izin bayar untuk "${item.nama}" aktif ${menit} menit.`
        : `Izin pakai API Key "${item.nama}" aktif ${menit} menit.`
    );
  };

  const handleGabungPending = async () => {
    const res = await callApi<{ ok?: boolean; masuk?: number }>('/pending/merge', {
      method: 'POST',
      body: '{}',
    });
    if (res.ok) {
      Message.success(`${res.masuk || 0} entri dari Form Aman digabung ke Brankas.`);
      await muatSemua();
    }
  };

  const handleUnduhCadangan = async () => {
    const res = await callApi<{ ok?: boolean; pesan?: string; [k: string]: unknown }>('/cadangan');
    if (!res.ok) {
      Message.error(res.pesan || 'Gagal menyiapkan cadangan terenkripsi.');
      return;
    }
    const blob = new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sorbit-brankas-cadangan-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    Message.success('Cadangan terenkripsi AES-256-GCM berhasil diunduh.');
  };

  const hitunganTab = useMemo(() => {
    const c: Record<BrankasFilterTab, number> = { semua: items.length, login: 0, kartu: 0, kunci: 0, kontak: 0 };
    for (const it of items) {
      c[it.jenis] = (c[it.jenis] || 0) + 1;
    }
    return c;
  }, [items]);

  const daftarTampil = useMemo(() => filterBrankasItems(items, tab, cari), [items, tab, cari]);

  // ===== LAYAR TERKUNCI / BUAT BRANKAS BARU =====
  if (!tiket) {
    const belumAda = status ? !status.ada : false;
    return (
      <div className='flex flex-col h-full min-h-0 bg-1'>
        <div className='shrink-0 border-b border-solid border-[var(--color-border-2)] px-14px py-12px'>
          <div className='max-w-720px mx-auto flex items-center justify-between gap-10px'>
            <div>
              <div className='text-16px font-[600] text-t-primary leading-tight'>Brankas</div>
              <div className='text-11px text-t-secondary mt-2px'>Vault rahasia terenkripsi AES-256-GCM</div>
            </div>
            <span className='px-10px py-3px rd-999px text-11px font-[600] bg-fill-2 border border-solid border-[var(--color-border-2)] text-t-secondary'>
              {loading ? 'Memeriksa…' : belumAda ? 'Belum dibuat' : 'Terkunci'}
            </span>
          </div>
        </div>

        <div className='flex-1 min-h-0 overflow-y-auto px-16px py-24px flex items-center justify-center'>
          <div className='w-full max-w-420px flex flex-col gap-12px'>
            <div
              className='p-22px rd-18px border border-solid flex flex-col items-center text-center'
              style={{
                background: 'var(--color-fill-1)',
                borderColor: 'var(--sorbit-accent-border, var(--color-border-2))',
              }}
            >
              <div
                className='size-56px rd-16px flex items-center justify-center mb-14px border border-solid'
                style={{
                  background: 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.18))',
                  borderColor: 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.4))',
                  color: 'var(--sorbit-accent-text, rgb(var(--primary-6)))',
                }}
              >
                <Lock theme='outline' size='26' fill='currentColor' />
              </div>

              <div className='text-18px font-[700] text-t-primary'>
                {belumAda ? 'Buat Brankas Bos' : 'Buka Brankas Bos'}
              </div>
              <div className='text-12px text-t-secondary leading-relaxed mt-6px mb-16px'>
                Frasa sandi master hanya ada di kepala Bos dan tidak pernah disimpan di server maupun dibagikan ke agen.
              </div>

              <div className='w-full text-left flex flex-col gap-10px'>
                <div>
                  <div className='text-12px font-[500] text-t-secondary mb-4px'>Frasa Sandi Master</div>
                  <Input.Password
                    value={frasa}
                    onChange={setFrasa}
                    placeholder={belumAda ? 'Minimal 8 karakter kuat…' : 'Masukkan frasa sandi…'}
                    onPressEnter={() => void handleBukaAtauBuat()}
                    autoFocus
                  />
                </div>
                {belumAda && (
                  <div>
                    <div className='text-12px font-[500] text-t-secondary mb-4px'>Ulangi Frasa Sandi</div>
                    <Input.Password
                      value={konfirmasiBaru}
                      onChange={setKonfirmasiBaru}
                      placeholder='Ketik ulang frasa sandi…'
                      onPressEnter={() => void handleBukaAtauBuat()}
                    />
                  </div>
                )}
                {pesanBuka && <div className='text-12px text-[#fb7185]'>{pesanBuka}</div>}
                <Button
                  type='primary'
                  long
                  size='large'
                  loading={bukaSibuk}
                  onClick={() => void handleBukaAtauBuat()}
                >
                  {belumAda ? 'Buat & Buka Brankas' : 'Buka Brankas'}
                </Button>
              </div>

              <div className='mt-14px flex items-center justify-center gap-8px flex-wrap'>
                <span className='px-9px py-3px rd-999px text-11px bg-fill-2 text-t-tertiary border border-solid border-[var(--color-border-2)]'>
                  AES-256-GCM + Scrypt
                </span>
                <span className='px-9px py-3px rd-999px text-11px bg-fill-2 text-t-tertiary border border-solid border-[var(--color-border-2)]'>
                  Auto-kunci {status?.sesi_menit || 15} menit
                </span>
              </div>
            </div>

            {status && status.pending > 0 && (
              <div
                className='px-14px py-10px rd-12px text-12px flex items-center gap-8px border border-solid'
                style={{
                  background: 'rgba(245, 158, 11, 0.12)',
                  borderColor: 'rgba(245, 158, 11, 0.35)',
                  color: '#fde68a',
                }}
              >
                <Lightning theme='outline' size='15' fill='currentColor' className='shrink-0' />
                <span>
                  <strong>{status.pending} entri antrean</strong> dari Form Aman siap digabung begitu Brankas dibuka.
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ===== LAYAR UTAMA TERBUKA =====
  const tabList: Array<{ key: BrankasFilterTab; label: string }> = [
    { key: 'semua', label: 'Semua' },
    { key: 'login', label: 'Login' },
    { key: 'kunci', label: 'Kunci & API' },
    { key: 'kartu', label: 'Kartu' },
    { key: 'kontak', label: 'Kontak' },
  ];

  const menuLainnya = (
    <Menu
      onClickMenuItem={(key) => {
        if (key === 'form') setModalFormAman(true);
        else if (key === 'audit') setModalAudit(true);
        else if (key === 'cadangan') void handleUnduhCadangan();
        else if (key === 'frasa') setModalGantiFrasa(true);
      }}
    >
      <Menu.Item key='form'>Buat Form Aman (15 mnt)</Menu.Item>
      <Menu.Item key='audit'>Riwayat Audit &amp; Keamanan</Menu.Item>
      <Menu.Item key='cadangan'>Unduh Cadangan Terenkripsi</Menu.Item>
      <Menu.Item key='frasa'>Ganti Frasa Sandi Master</Menu.Item>
    </Menu>
  );

  return (
    <div className='flex flex-col h-full min-h-0 bg-1 relative'>
      {/* Header Terbuka */}
      <div className='shrink-0 border-b border-solid border-[var(--color-border-2)] px-14px py-10px'>
        <div className='max-w-820px mx-auto flex items-center gap-8px flex-wrap'>
          <div className='flex-1 min-w-120px'>
            <div className='flex items-center gap-6px'>
              <span className='text-16px font-[600] text-t-primary leading-tight'>Brankas</span>
              <span
                className='text-11px font-[600] px-8px py-1px rd-999px border border-solid'
                style={{
                  background: 'rgba(16, 185, 129, 0.14)',
                  borderColor: 'rgba(52, 211, 153, 0.35)',
                  color: '#6ee7b7',
                }}
              >
                ● {formatCountdown(sisaDetik)}
              </span>
            </div>
            <div className='text-11px text-t-secondary mt-2px'>{items.length} entri tersimpan aman</div>
          </div>

          <div className='flex items-center gap-6px shrink-0'>
            <Button
              size='small'
              type='secondary'
              icon={<Lock theme='outline' size='13' fill='currentColor' />}
              onClick={() => void handleKunci()}
            >
              Kunci
            </Button>
            <Button
              size='small'
              type='primary'
              icon={<Plus theme='outline' size='14' fill='currentColor' />}
              onClick={() => {
                setEditingItem(null);
                setModalEntri(true);
              }}
            >
              Baru
            </Button>
            <Dropdown droplist={menuLainnya} trigger='click' position='br'>
              <button
                type='button'
                className='size-28px inline-flex items-center justify-center rd-8px bg-fill-2 border border-solid border-[var(--color-border-2)] text-t-primary cursor-pointer hover:bg-fill-3'
                aria-label='Menu keamanan Brankas'
              >
                <MoreOne theme='outline' size='16' fill='currentColor' />
              </button>
            </Dropdown>
          </div>
        </div>
      </div>

      {/* Konten Scrollable */}
      <div className='flex-1 min-h-0 overflow-y-auto px-14px py-12px pb-64px'>
        <div className='max-w-820px mx-auto flex flex-col gap-12px'>
          {/* Banner Antrean Form Aman */}
          {status && status.pending > 0 && (
            <div
              className='px-12px py-10px rd-12px border border-solid flex items-center justify-between gap-10px flex-wrap'
              style={{
                background: 'rgba(245, 158, 11, 0.12)',
                borderColor: 'rgba(245, 158, 11, 0.35)',
              }}
            >
              <div className='text-12px text-[#fde68a]'>
                Ada <strong>{status.pending} entri baru</strong> menunggu dari Form Aman.
              </div>
              <Button size='mini' type='primary' onClick={() => void handleGabungPending()}>
                Gabung ke Brankas
              </Button>
            </div>
          )}

          {/* Pencarian Instan */}
          <div className='flex items-center gap-8px px-12px h-38px rd-10px bg-fill-2 border border-solid border-transparent focus-within:border-[var(--color-primary-6)]'>
            <Search theme='outline' size='16' fill='currentColor' className='text-t-secondary shrink-0' />
            <input
              className='flex-1 bg-transparent outline-none text-13px text-t-primary'
              placeholder='Cari akun, kartu, API key, atau catatan…'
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

          {/* Tab Kategori */}
          <div className='flex items-center gap-6px overflow-x-auto pb-2px'>
            {tabList.map((item) => {
              const aktif = tab === item.key;
              return (
                <button
                  key={item.key}
                  type='button'
                  className='shrink-0 inline-flex items-center gap-6px px-12px h-32px rd-999px text-12px cursor-pointer border border-solid transition-colors'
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
                    {hitunganTab[item.key]}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Daftar Kartu Entri */}
          {loading && items.length === 0 ? (
            <div className='py-28px text-center text-13px text-t-secondary'>Memuat isi Brankas…</div>
          ) : daftarTampil.length === 0 ? (
            <div className='py-32px px-16px text-center rd-14px border border-dashed border-[var(--color-border-2)] text-13px text-t-secondary flex flex-col items-center gap-10px'>
              <Shield theme='outline' size='28' fill='currentColor' className='opacity-50' />
              <div>
                {cari.trim()
                  ? `Tidak ada entri yang cocok dengan "${cari.trim()}".`
                  : 'Belum ada entri di kategori ini. Ketuk "+ Baru" untuk menyimpan rahasia dengan aman.'}
              </div>
            </div>
          ) : (
            <div className='flex flex-col gap-10px'>
              {daftarTampil.map((it) => {
                const kStyle = KIND_STYLE[it.jenis];
                const refKode = primaryAgentRef(it);
                const sedangDiintip = intipItem?.item.id === it.id ? intipItem : null;
                const sisaIzin = izinAktif[it.id] || 0;

                return (
                  <div
                    key={it.id}
                    className='p-14px rd-14px bg-fill-1 border border-solid flex flex-col gap-8px transition-colors'
                    style={{
                      borderColor: it.favorit
                        ? 'var(--sorbit-accent-border, var(--color-border-2))'
                        : 'var(--color-border-2)',
                    }}
                  >
                    {/* Baris Judul */}
                    <div className='flex items-center gap-8px'>
                      <button
                        type='button'
                        className='p-2px bg-transparent border-none cursor-pointer shrink-0'
                        style={{ color: it.favorit ? '#fbbf24' : 'var(--color-text-3)' }}
                        onClick={() => void handleToggleFavorit(it)}
                        aria-label={it.favorit ? 'Hapus dari favorit' : 'Tandai favorit'}
                      >
                        <Star theme={it.favorit ? 'filled' : 'outline'} size='16' fill='currentColor' />
                      </button>
                      <div className='text-14px font-[600] text-t-primary truncate flex-1'>{it.nama}</div>
                      {it.sekali && (
                        <span className='text-10px px-6px py-1px rd-999px bg-fill-2 text-t-tertiary border border-solid border-[var(--color-border-2)]'>
                          Sekali pakai
                        </span>
                      )}
                      <span
                        className='text-10px font-[600] px-8px py-2px rd-999px border border-solid shrink-0'
                        style={{ background: kStyle.bg, borderColor: kStyle.border, color: kStyle.text }}
                      >
                        {LABEL_JENIS[it.jenis]}
                      </span>
                    </div>

                    {/* Subjudul Aman */}
                    <div className='text-12px text-t-secondary break-words'>{buildItemSubtitle(it)}</div>

                    {/* Catatan Kapan Dipakai & Kode Agen */}
                    <div className='flex items-center gap-6px flex-wrap'>
                      {it.waktu && (
                        <span
                          className='text-11px px-8px py-2px rd-6px border border-solid'
                          style={{
                            background: 'rgba(245, 158, 11, 0.1)',
                            borderColor: 'rgba(245, 158, 11, 0.25)',
                            color: '#fde68a',
                          }}
                        >
                          {it.waktu}
                        </span>
                      )}
                      {refKode && (
                        <button
                          type='button'
                          title='Salin kode isian untuk agen AI'
                          className='text-10px font-mono px-7px py-2px rd-6px bg-fill-2 text-t-tertiary border border-solid border-[var(--color-border-2)] cursor-pointer hover:text-t-primary'
                          onClick={() => {
                            void navigator.clipboard.writeText(refKode);
                            Message.success(`Kode agen "${refKode}" disalin.`);
                          }}
                        >
                          kode agen: {refKode}
                        </button>
                      )}
                    </div>

                    {/* Panel Intip Rahasia Sementara (Auto-tutup 15 detik) */}
                    {sedangDiintip && (
                      <div className='p-10px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] flex flex-col gap-6px text-12px'>
                        <div className='flex items-center justify-between text-11px text-t-tertiary'>
                          <span>Pratinjau rahasia · otomatis tertutup dalam {sedangDiintip.sisa} dtk</span>
                          <button
                            type='button'
                            className='bg-transparent border-none text-t-secondary cursor-pointer text-11px'
                            onClick={() => setIntipItem(null)}
                          >
                            Tutup
                          </button>
                        </div>
                        {sedangDiintip.item.sandi && (
                          <div className='font-mono break-all text-t-primary'>
                            <span className='text-t-tertiary'>Sandi: </span>
                            {sedangDiintip.item.sandi}
                          </div>
                        )}
                        {sedangDiintip.item.nomor && (
                          <div className='font-mono break-all text-t-primary'>
                            <span className='text-t-tertiary'>Nomor: </span>
                            {sedangDiintip.item.nomor}
                          </div>
                        )}
                        {sedangDiintip.item.cvv && (
                          <div className='font-mono break-all text-t-primary'>
                            <span className='text-t-tertiary'>CVV: </span>
                            {sedangDiintip.item.cvv}
                          </div>
                        )}
                        {sedangDiintip.item.nilai && (
                          <div className='font-mono break-all text-t-primary'>
                            <span className='text-t-tertiary'>Token: </span>
                            {sedangDiintip.item.nilai}
                          </div>
                        )}
                        {sedangDiintip.item.catatan && (
                          <div className='text-t-secondary whitespace-pre-wrap'>
                            <span className='text-t-tertiary'>Catatan: </span>
                            {sedangDiintip.item.catatan}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Baris Tombol Aksi */}
                    <div className='flex items-center gap-6px flex-wrap pt-2px'>
                      {it.jenis === 'login' && (
                        <>
                          <Button
                            size='mini'
                            type='primary'
                            icon={<Copy theme='outline' size='12' fill='currentColor' />}
                            onClick={() => void salinRahasia(it.id, 'sandi', 'Sandi', true)}
                          >
                            Salin Sandi
                          </Button>
                          <Button
                            size='mini'
                            type='secondary'
                            onClick={() => void salinRahasia(it.id, 'pengguna', 'Pengguna', false)}
                          >
                            Salin User
                          </Button>
                        </>
                      )}

                      {it.jenis === 'kunci' && (
                        <>
                          <Button
                            size='mini'
                            type='primary'
                            icon={<Copy theme='outline' size='12' fill='currentColor' />}
                            onClick={() => void salinRahasia(it.id, 'nilai', 'Token API', true)}
                          >
                            Salin Token
                          </Button>
                          <Button
                            size='mini'
                            type='secondary'
                            icon={<Lightning theme='outline' size='12' fill='currentColor' />}
                            onClick={() => void handleBeriIzin(it)}
                          >
                            {sisaIzin > 0 ? `Izin Aktif ${formatCountdown(sisaIzin)}` : 'Izin Agen 5 Mnt'}
                          </Button>
                        </>
                      )}

                      {it.jenis === 'kartu' && (
                        <>
                          <Button
                            size='mini'
                            type='primary'
                            icon={<Lightning theme='outline' size='12' fill='currentColor' />}
                            onClick={() => void handleBeriIzin(it)}
                          >
                            {sisaIzin > 0 ? `Izin Bayar ${formatCountdown(sisaIzin)}` : 'Izinkan Bayar 5 Mnt'}
                          </Button>
                          <Button
                            size='mini'
                            type='secondary'
                            onClick={() => void salinRahasia(it.id, 'nomor', 'Nomor Kartu', true)}
                          >
                            Salin Nomor
                          </Button>
                        </>
                      )}

                      {it.jenis === 'kontak' && (
                        <>
                          {it.email && (
                            <Button
                              size='mini'
                              type='primary'
                              onClick={() => void salinRahasia(it.id, 'email', 'Email', false)}
                            >
                              Salin Email
                            </Button>
                          )}
                          {it.telepon && (
                            <Button
                              size='mini'
                              type='secondary'
                              onClick={() => void salinRahasia(it.id, 'telepon', 'Nomor HP', false)}
                            >
                              Salin HP
                            </Button>
                          )}
                        </>
                      )}

                      <Button
                        size='mini'
                        type='secondary'
                        icon={
                          sedangDiintip ? (
                            <PreviewCloseOne theme='outline' size='12' fill='currentColor' />
                          ) : (
                            <PreviewOpen theme='outline' size='12' fill='currentColor' />
                          )
                        }
                        onClick={() => void handleIntip(it.id)}
                      >
                        {sedangDiintip ? 'Tutup' : 'Intip'}
                      </Button>
                      <Button
                        size='mini'
                        type='secondary'
                        icon={<Editor theme='outline' size='12' fill='currentColor' />}
                        onClick={() => void handleUbah(it.id)}
                      >
                        Ubah
                      </Button>
                      <Button
                        size='mini'
                        type='text'
                        status='danger'
                        icon={<Delete theme='outline' size='12' fill='currentColor' />}
                        onClick={() => handleHapus(it)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bilah Toast Melayang Auto-Hapus Clipboard 30 Detik */}
      {clipboardTimer && (
        <div
          className='fixed bottom-18px left-1/2 -translate-x-1/2 z-50 px-14px py-8px rd-999px text-12px flex items-center gap-8px border border-solid shadow-lg'
          style={{
            background: 'rgba(15, 23, 42, 0.94)',
            borderColor: 'rgba(56, 189, 248, 0.45)',
            color: '#e0f2fe',
          }}
        >
          <span>
            ✓ {clipboardTimer.label} tersalin · clipboard dibersihkan dalam{' '}
            <strong style={{ color: '#38bdf8' }}>{clipboardTimer.sisa} dtk</strong>
          </span>
        </div>
      )}

      {/* Modal Pendukung */}
      <ModalEntriBrankas
        visible={modalEntri}
        editingItem={editingItem}
        defaultJenis={tab === 'semua' ? 'login' : tab}
        onClose={() => {
          setModalEntri(false);
          setEditingItem(null);
        }}
        onSaved={() => void muatSemua()}
        callApi={callApi}
      />

      <ModalAuditDanKeamanan
        visible={modalAudit}
        onClose={() => setModalAudit(false)}
        callApi={callApi}
        onDownloadBackup={() => void handleUnduhCadangan()}
        onOpenChangePassphrase={() => setModalGantiFrasa(true)}
        onOpenFormAman={() => setModalFormAman(true)}
      />

      <ModalFormAman
        visible={modalFormAman}
        onClose={() => setModalFormAman(false)}
        callApi={callApi}
      />

      <ModalGantiFrasa
        visible={modalGantiFrasa}
        onClose={() => setModalGantiFrasa(false)}
        onChanged={() => {
          kunciLokal();
          void muatSemua();
        }}
        callApi={callApi}
      />
    </div>
  );
};

export default BrankasPage;

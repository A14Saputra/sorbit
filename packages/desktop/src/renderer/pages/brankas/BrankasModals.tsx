/**
 * Modal pendukung Brankas Sorbit v3:
 * - Tambah / Ubah Entri (+ Generator Sandi Kuat & indikator kekuatan)
 * - Riwayat Audit & Keamanan (Cadangan Terenkripsi, Ganti Frasa, Form Aman)
 * - Form Aman (tautan 15 menit & blok ```brankas-form untuk chat)
 * - Ganti Frasa Sandi Master
 */

import React, { useEffect, useState } from 'react';
import { Button, Input, Message, Modal, Switch } from '@arco-design/web-react';
import {
  Copy,
  Download,
  Key,
  Lightning,
  PreviewCloseOne,
  PreviewOpen,
  Shield,
} from '@icon-park/react';
import {
  evaluatePasswordStrength,
  formatAuditAction,
  formatAuditTime,
  generateStrongPassword,
  LABEL_JENIS,
  type BrankasAuditItem,
  type BrankasItemPenuh,
  type BrankasJenis,
} from './brankasUtils';

export type BrankasApiFn = <T = Record<string, unknown>>(jalur: string, opsi?: RequestInit) => Promise<T>;

const JENIS_LIST: BrankasJenis[] = ['login', 'kartu', 'kunci', 'kontak'];
const PANJANG_SANDI = [16, 20, 24, 32];

type ModalEntriProps = {
  visible: boolean;
  editingItem: BrankasItemPenuh | null;
  defaultJenis: BrankasJenis;
  onClose: () => void;
  onSaved: () => void;
  callApi: BrankasApiFn;
};

export const ModalEntriBrankas: React.FC<ModalEntriProps> = ({
  visible,
  editingItem,
  defaultJenis,
  onClose,
  onSaved,
  callApi,
}) => {
  const [jenis, setJenis] = useState<BrankasJenis>(defaultJenis);
  const [nama, setNama] = useState('');
  const [situs, setSitus] = useState('');
  const [alamat, setAlamat] = useState('');
  const [pengguna, setPengguna] = useState('');
  const [sandi, setSandi] = useState('');
  const [pemegang, setPemegang] = useState('');
  const [nomor, setNomor] = useState('');
  const [kedaluwarsa, setKedaluwarsa] = useState('');
  const [cvv, setCvv] = useState('');
  const [layanan, setLayanan] = useState('');
  const [pengenal, setPengenal] = useState('');
  const [nilai, setNilai] = useState('');
  const [email, setEmail] = useState('');
  const [telepon, setTelepon] = useState('');
  const [waktu, setWaktu] = useState('');
  const [catatan, setCatatan] = useState('');
  const [favorit, setFavorit] = useState(false);
  const [sekali, setSekali] = useState(false);
  const [tampilRahasia, setTampilRahasia] = useState(false);
  const [panjangSandi, setPanjangSandi] = useState(20);
  const [menyimpan, setMenyimpan] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setTampilRahasia(false);
    if (editingItem) {
      setJenis(editingItem.jenis);
      setNama(editingItem.nama || '');
      setSitus(editingItem.situs || '');
      setAlamat(editingItem.alamat || '');
      setPengguna(editingItem.pengguna || '');
      setSandi(editingItem.sandi || '');
      setPemegang(editingItem.pemegang || '');
      setNomor(editingItem.nomor || '');
      setKedaluwarsa(editingItem.kedaluwarsa || '');
      setCvv(editingItem.cvv || '');
      setLayanan(editingItem.layanan || '');
      setPengenal(editingItem.pengenal || '');
      setNilai(editingItem.nilai || '');
      setEmail(editingItem.email || '');
      setTelepon(editingItem.telepon || '');
      setWaktu(editingItem.waktu || '');
      setCatatan(editingItem.catatan || '');
      setFavorit(Boolean(editingItem.favorit));
      setSekali(Boolean(editingItem.sekali));
    } else {
      setJenis(defaultJenis);
      setNama('');
      setSitus('');
      setAlamat('');
      setPengguna('');
      setSandi('');
      setPemegang('');
      setNomor('');
      setKedaluwarsa('');
      setCvv('');
      setLayanan('');
      setPengenal('');
      setNilai('');
      setEmail('');
      setTelepon('');
      setWaktu('');
      setCatatan('');
      setFavorit(false);
      setSekali(false);
    }
  }, [visible, editingItem, defaultJenis]);

  const strength = evaluatePasswordStrength(sandi);

  const handleSimpan = async () => {
    setMenyimpan(true);
    try {
      const payload: Record<string, unknown> = {
        jenis,
        nama: nama.trim(),
        waktu: waktu.trim(),
        catatan: catatan.trim(),
        favorit,
        sekali,
      };
      if (editingItem?.id) payload.id = editingItem.id;
      if (jenis === 'login') {
        payload.situs = situs.trim();
        payload.alamat = alamat.trim();
        payload.pengguna = pengguna.trim();
        payload.sandi = sandi;
      } else if (jenis === 'kartu') {
        payload.pemegang = pemegang.trim();
        payload.nomor = nomor.trim();
        payload.kedaluwarsa = kedaluwarsa.trim();
        payload.cvv = cvv.trim();
      } else if (jenis === 'kunci') {
        payload.layanan = layanan.trim();
        payload.pengenal = pengenal.trim();
        payload.nilai = nilai.trim();
        payload.kedaluwarsa = kedaluwarsa.trim();
      } else {
        payload.email = email.trim();
        payload.telepon = telepon.trim();
        payload.alamat = alamat.trim();
      }

      const res = await callApi<{ ok?: boolean; pesan?: string }>('/items', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        Message.error(res.pesan || 'Gagal menyimpan entri.');
        return;
      }
      Message.success(editingItem ? 'Entri Brankas diperbarui.' : 'Entri disimpan aman ke Brankas.');
      onSaved();
      onClose();
    } finally {
      setMenyimpan(false);
    }
  };

  return (
    <Modal
      visible={visible}
      title={editingItem ? `Ubah ${LABEL_JENIS[jenis]}` : 'Tambah Entri Brankas'}
      okText='Simpan ke Brankas'
      cancelText='Batal'
      confirmLoading={menyimpan}
      onOk={() => void handleSimpan()}
      onCancel={onClose}
      style={{ width: 'min(520px, 95vw)' }}
      unmountOnExit
    >
      <div className='flex flex-col gap-12px max-h-70vh overflow-y-auto pr-2px'>
        {/* Pemilih kategori (hanya saat tambah baru) */}
        {!editingItem && (
          <div className='grid grid-cols-4 gap-4px p-4px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)]'>
            {JENIS_LIST.map((j) => {
              const aktif = jenis === j;
              return (
                <button
                  key={j}
                  type='button'
                  className='py-6px px-4px rd-8px text-11px font-[600] cursor-pointer border border-solid transition-colors'
                  style={{
                    background: aktif ? 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.28))' : 'transparent',
                    borderColor: aktif ? 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.5))' : 'transparent',
                    color: aktif ? 'var(--color-text-1)' : 'var(--color-text-2)',
                  }}
                  onClick={() => setJenis(j)}
                >
                  {j === 'kunci' ? 'Kunci API' : LABEL_JENIS[j]}
                </button>
              );
            })}
          </div>
        )}

        <div>
          <div className='text-12px text-t-secondary mb-4px'>Nama Entri</div>
          <Input value={nama} onChange={setNama} placeholder='Mis. GitHub Utama, OpenAI API, Kartu Debit' maxLength={120} />
        </div>

        {jenis === 'login' && (
          <>
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-10px'>
              <div>
                <div className='text-12px text-t-secondary mb-4px'>Situs (domain)</div>
                <Input value={situs} onChange={setSitus} placeholder='github.com' />
              </div>
              <div>
                <div className='text-12px text-t-secondary mb-4px'>Pengguna / Email</div>
                <Input value={pengguna} onChange={setPengguna} placeholder='bos@sorbit.id' />
              </div>
            </div>
            <div>
              <div className='text-12px text-t-secondary mb-4px'>Alamat Halaman Login (opsional)</div>
              <Input value={alamat} onChange={setAlamat} placeholder='https://github.com/login' />
            </div>
            <div>
              <div className='flex items-center justify-between mb-4px'>
                <span className='text-12px text-t-secondary'>Sandi</span>
                <button
                  type='button'
                  className='inline-flex items-center gap-4px text-11px text-t-secondary bg-transparent border-none cursor-pointer hover:text-t-primary'
                  onClick={() => setTampilRahasia((v) => !v)}
                >
                  {tampilRahasia ? (
                    <PreviewCloseOne theme='outline' size='13' fill='currentColor' />
                  ) : (
                    <PreviewOpen theme='outline' size='13' fill='currentColor' />
                  )}
                  <span>{tampilRahasia ? 'Sembunyikan' : 'Tampilkan'}</span>
                </button>
              </div>
              <Input
                type={tampilRahasia ? 'text' : 'password'}
                value={sandi}
                onChange={setSandi}
                placeholder='Masukkan sandi atau buat acak di bawah'
                autoComplete='new-password'
              />
              {/* Generator Sandi Kuat */}
              <div className='mt-8px p-10px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] flex flex-col gap-8px'>
                <div className='flex items-center justify-between gap-6px flex-wrap'>
                  <Button
                    size='mini'
                    type='secondary'
                    icon={<Lightning theme='outline' size='13' fill='currentColor' />}
                    onClick={() => {
                      setSandi(generateStrongPassword(panjangSandi));
                      setTampilRahasia(true);
                    }}
                  >
                    Buat Sandi Kuat
                  </Button>
                  <div className='flex items-center gap-4px'>
                    {PANJANG_SANDI.map((len) => (
                      <button
                        key={len}
                        type='button'
                        className='px-7px py-2px rd-6px text-11px cursor-pointer border border-solid'
                        style={{
                          background:
                            panjangSandi === len
                              ? 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.25))'
                              : 'var(--color-fill-1)',
                          borderColor:
                            panjangSandi === len
                              ? 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.5))'
                              : 'var(--color-border-2)',
                          color: 'var(--color-text-1)',
                        }}
                        onClick={() => setPanjangSandi(len)}
                      >
                        {len}
                      </button>
                    ))}
                  </div>
                </div>
                <div className='h-5px rd-999px bg-fill-3 overflow-hidden'>
                  <div
                    className='h-full rd-999px transition-all duration-200'
                    style={{ width: `${strength.persen}%`, background: strength.warna }}
                  />
                </div>
                <div className='text-11px' style={{ color: strength.warna }}>
                  Kekuatan: {strength.label}
                  {sandi ? ` · ${sandi.length} karakter` : ''}
                </div>
              </div>
            </div>
          </>
        )}

        {jenis === 'kartu' && (
          <>
            <div>
              <div className='text-12px text-t-secondary mb-4px'>Nama Pemegang Kartu</div>
              <Input value={pemegang} onChange={setPemegang} placeholder='Nama di kartu' />
            </div>
            <div>
              <div className='flex items-center justify-between mb-4px'>
                <span className='text-12px text-t-secondary'>Nomor Kartu</span>
                <button
                  type='button'
                  className='text-11px text-t-secondary bg-transparent border-none cursor-pointer'
                  onClick={() => setTampilRahasia((v) => !v)}
                >
                  {tampilRahasia ? 'Sembunyikan' : 'Tampilkan'}
                </button>
              </div>
              <Input
                type={tampilRahasia ? 'text' : 'password'}
                value={nomor}
                onChange={setNomor}
                placeholder='16 digit nomor kartu'
              />
            </div>
            <div className='grid grid-cols-2 gap-10px'>
              <div>
                <div className='text-12px text-t-secondary mb-4px'>Masa Berlaku (BB/TT)</div>
                <Input value={kedaluwarsa} onChange={setKedaluwarsa} placeholder='08/29' />
              </div>
              <div>
                <div className='text-12px text-t-secondary mb-4px'>CVV</div>
                <Input
                  type={tampilRahasia ? 'text' : 'password'}
                  value={cvv}
                  onChange={setCvv}
                  placeholder='3-4 digit'
                />
              </div>
            </div>
          </>
        )}

        {jenis === 'kunci' && (
          <>
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-10px'>
              <div>
                <div className='text-12px text-t-secondary mb-4px'>Layanan / Platform</div>
                <Input value={layanan} onChange={setLayanan} placeholder='OpenAI, GitHub, Telegram…' />
              </div>
              <div>
                <div className='text-12px text-t-secondary mb-4px'>Pengenal / Proyek (opsional)</div>
                <Input value={pengenal} onChange={setPengenal} placeholder='Sorbit / Bot Utama' />
              </div>
            </div>
            <div>
              <div className='flex items-center justify-between mb-4px'>
                <span className='text-12px text-t-secondary'>Nilai API Key / Token Rahasia</span>
                <button
                  type='button'
                  className='text-11px text-t-secondary bg-transparent border-none cursor-pointer'
                  onClick={() => setTampilRahasia((v) => !v)}
                >
                  {tampilRahasia ? 'Sembunyikan' : 'Tampilkan'}
                </button>
              </div>
              <Input
                type={tampilRahasia ? 'text' : 'password'}
                value={nilai}
                onChange={setNilai}
                placeholder='sk-..., ghp_..., token rahasia'
              />
            </div>
            <div>
              <div className='text-12px text-t-secondary mb-4px'>Kedaluwarsa (opsional)</div>
              <Input value={kedaluwarsa} onChange={setKedaluwarsa} placeholder='Mis. 2027-06 atau Tanpa batas' />
            </div>
          </>
        )}

        {jenis === 'kontak' && (
          <>
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-10px'>
              <div>
                <div className='text-12px text-t-secondary mb-4px'>Email</div>
                <Input value={email} onChange={setEmail} placeholder='nama@domain.id' />
              </div>
              <div>
                <div className='text-12px text-t-secondary mb-4px'>Nomor HP</div>
                <Input value={telepon} onChange={setTelepon} placeholder='08xxxxxxxxxx' />
              </div>
            </div>
            <div>
              <div className='text-12px text-t-secondary mb-4px'>Alamat</div>
              <Input value={alamat} onChange={setAlamat} placeholder='Alamat lengkap (opsional)' />
            </div>
          </>
        )}

        <div>
          <div className='text-12px text-t-secondary mb-4px'>Kapan Dipakai (opsional)</div>
          <Input value={waktu} onChange={setWaktu} placeholder='Mis. Login panel VPS atau deploy repo' />
        </div>

        <div>
          <div className='text-12px text-t-secondary mb-4px'>Catatan Terenkripsi (opsional)</div>
          <Input.TextArea
            value={catatan}
            onChange={setCatatan}
            placeholder='Kode pemulihan, catatan keamanan, dll.'
            autoSize={{ minRows: 2, maxRows: 4 }}
          />
        </div>

        <div className='flex flex-col gap-8px'>
          <label className='flex items-center justify-between px-10px py-8px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] text-12px text-t-primary cursor-pointer'>
            <span>★ Tandai sebagai Favorit (pin di atas)</span>
            <Switch size='small' checked={favorit} onChange={setFavorit} />
          </label>
          <label className='flex items-center justify-between px-10px py-8px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] text-12px text-t-primary cursor-pointer'>
            <span>Hapus otomatis setelah dipakai agen sekali</span>
            <Switch size='small' checked={sekali} onChange={setSekali} />
          </label>
        </div>
      </div>
    </Modal>
  );
};

type ModalAuditProps = {
  visible: boolean;
  onClose: () => void;
  callApi: BrankasApiFn;
  onDownloadBackup: () => void;
  onOpenChangePassphrase: () => void;
  onOpenFormAman: () => void;
};

export const ModalAuditDanKeamanan: React.FC<ModalAuditProps> = ({
  visible,
  onClose,
  callApi,
  onDownloadBackup,
  onOpenChangePassphrase,
  onOpenFormAman,
}) => {
  const [items, setItems] = useState<BrankasAuditItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!visible) return;
    let batal = false;
    setLoading(true);
    callApi<{ ok?: boolean; items?: BrankasAuditItem[] }>('/audit?batas=40')
      .then((res) => {
        if (!batal && res.ok && Array.isArray(res.items)) {
          setItems(res.items);
        }
      })
      .finally(() => {
        if (!batal) setLoading(false);
      });
    return () => {
      batal = true;
    };
  }, [visible, callApi]);

  return (
    <Modal
      visible={visible}
      title='Riwayat Audit & Keamanan Brankas'
      footer={
        <Button size='small' type='secondary' onClick={onClose}>
          Tutup
        </Button>
      }
      onCancel={onClose}
      style={{ width: 'min(520px, 95vw)' }}
      unmountOnExit
    >
      <div className='flex flex-col gap-14px'>
        <div className='text-12px text-t-secondary'>
          Catatan transparan setiap aktivitas buka, kunci, akses agen, maupun penolakan — tanpa pernah menyimpan nilai rahasia.
        </div>

        <div className='flex flex-col gap-6px max-h-260px overflow-y-auto'>
          {loading ? (
            <div className='py-20px text-center text-12px text-t-secondary'>Memuat riwayat audit…</div>
          ) : items.length === 0 ? (
            <div className='py-20px text-center text-12px text-t-tertiary'>Belum ada riwayat audit.</div>
          ) : (
            items.map((it, idx) => {
              const info = formatAuditAction(it.aksi);
              return (
                <div
                  key={`${it.at}-${idx}`}
                  className='flex items-start gap-10px px-10px py-8px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)]'
                >
                  <span
                    className='size-8px rd-full shrink-0 mt-5px'
                    style={{ background: info.warna }}
                  />
                  <div className='min-w-0 flex-1'>
                    <div className='text-12px font-[600] text-t-primary'>{info.judul}</div>
                    <div className='text-11px text-t-tertiary mt-2px truncate'>
                      {formatAuditTime(it.at)}
                      {it.ket ? ` · ${it.ket}` : ''}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className='p-12px rd-12px bg-fill-2 border border-solid border-[var(--color-border-2)] flex flex-col gap-8px'>
          <div className='text-13px font-[600] text-t-primary'>Cadangan &amp; Kontrol Master</div>
          <div className='text-11px text-t-secondary'>
            File cadangan tetap terenkripsi AES-256-GCM sehingga aman disimpan di HP atau Google Drive Bos.
          </div>
          <Button
            type='primary'
            size='small'
            icon={<Download theme='outline' size='14' fill='currentColor' />}
            onClick={onDownloadBackup}
          >
            Unduh Cadangan Terenkripsi (.json)
          </Button>
          <div className='grid grid-cols-1 sm:grid-cols-2 gap-8px'>
            <Button
              type='secondary'
              size='small'
              icon={<Key theme='outline' size='14' fill='currentColor' />}
              onClick={() => {
                onClose();
                onOpenChangePassphrase();
              }}
            >
              Ganti Frasa Master
            </Button>
            <Button
              type='secondary'
              size='small'
              icon={<Shield theme='outline' size='14' fill='currentColor' />}
              onClick={() => {
                onClose();
                onOpenFormAman();
              }}
            >
              Buat Form Aman
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

type ModalFormAmanProps = {
  visible: boolean;
  onClose: () => void;
  callApi: BrankasApiFn;
};

export const ModalFormAman: React.FC<ModalFormAmanProps> = ({ visible, onClose, callApi }) => {
  const [jenis, setJenis] = useState<BrankasJenis>('login');
  const [nama, setNama] = useState('');
  const [sekali, setSekali] = useState(false);
  const [hasilUrl, setHasilUrl] = useState('');
  const [membuat, setMembuat] = useState(false);

  useEffect(() => {
    if (!visible) {
      setHasilUrl('');
      setNama('');
      setSekali(false);
    }
  }, [visible]);

  const buatTautan = async () => {
    setMembuat(true);
    try {
      const res = await callApi<{ ok?: boolean; url?: string; pesan?: string }>('/agen/form', {
        method: 'POST',
        body: JSON.stringify({ jenis, nama: nama.trim(), mode: sekali ? 'sekali' : 'simpan' }),
      });
      if (!res.ok || !res.url) {
        Message.error(res.pesan || 'Gagal membuat tautan Form Aman.');
        return;
      }
      setHasilUrl(res.url);
    } finally {
      setMembuat(false);
    }
  };

  const fullUrl = hasilUrl && typeof window !== 'undefined' ? `${window.location.origin}${hasilUrl}` : hasilUrl;

  return (
    <Modal
      visible={visible}
      title='Buat Form Aman (Berlaku 15 Menit)'
      footer={
        <div className='flex items-center justify-end gap-8px'>
          <Button size='small' type='secondary' onClick={onClose}>
            Tutup
          </Button>
          {!hasilUrl && (
            <Button size='small' type='primary' loading={membuat} onClick={() => void buatTautan()}>
              Buat Tautan
            </Button>
          )}
        </div>
      }
      onCancel={onClose}
      style={{ width: 'min(520px, 95vw)' }}
      unmountOnExit
    >
      <div className='flex flex-col gap-12px'>
        <div className='text-12px text-t-secondary'>
          Isian dari Form Aman langsung masuk ke Brankas terenkripsi dan tidak pernah lewat percakapan AI.
        </div>

        {!hasilUrl ? (
          <>
            <div className='grid grid-cols-4 gap-4px p-4px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)]'>
              {JENIS_LIST.map((j) => (
                <button
                  key={j}
                  type='button'
                  className='py-6px px-4px rd-8px text-11px font-[600] cursor-pointer border border-solid'
                  style={{
                    background:
                      jenis === j ? 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.28))' : 'transparent',
                    borderColor:
                      jenis === j ? 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.5))' : 'transparent',
                    color: jenis === j ? 'var(--color-text-1)' : 'var(--color-text-2)',
                  }}
                  onClick={() => setJenis(j)}
                >
                  {j === 'kunci' ? 'Kunci API' : LABEL_JENIS[j]}
                </button>
              ))}
            </div>
            <div>
              <div className='text-12px text-t-secondary mb-4px'>Nama Entri (opsional)</div>
              <Input value={nama} onChange={setNama} placeholder='Mis. Akun klien proyek web' />
            </div>
            <label className='flex items-center justify-between px-10px py-8px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] text-12px text-t-primary cursor-pointer'>
              <span>Dipakai sekali lalu otomatis dihapus</span>
              <Switch size='small' checked={sekali} onChange={setSekali} />
            </label>
          </>
        ) : (
          <div className='flex flex-col gap-10px'>
            <div className='flex items-center gap-6px'>
              <Input value={fullUrl} readOnly />
              <Button
                size='small'
                type='primary'
                icon={<Copy theme='outline' size='13' fill='currentColor' />}
                onClick={() => {
                  void navigator.clipboard.writeText(fullUrl);
                  Message.success('Tautan Form Aman disalin.');
                }}
              >
                Salin
              </Button>
            </div>
            <div className='flex items-center gap-8px flex-wrap'>
              <Button
                size='mini'
                type='secondary'
                onClick={() => {
                  void navigator.clipboard.writeText(`\`\`\`brankas-form\n${hasilUrl}\n\`\`\``);
                  Message.success('Blok kartu chat disalin.');
                }}
              >
                Salin Kartu untuk Chat
              </Button>
              <a
                href={hasilUrl}
                target='_blank'
                rel='noreferrer'
                className='text-12px'
                style={{ color: 'var(--sorbit-accent-text, rgb(var(--primary-6)))' }}
              >
                Buka Form di Tab Baru ↗
              </a>
            </div>
            <iframe
              src={hasilUrl}
              title='Pratinjau Form Aman'
              className='w-full h-360px rd-12px border border-solid border-[var(--color-border-2)] bg-transparent'
            />
          </div>
        )}
      </div>
    </Modal>
  );
};

type ModalGantiFrasaProps = {
  visible: boolean;
  onClose: () => void;
  onChanged: () => void;
  callApi: BrankasApiFn;
};

export const ModalGantiFrasa: React.FC<ModalGantiFrasaProps> = ({ visible, onClose, onChanged, callApi }) => {
  const [lama, setLama] = useState('');
  const [baru, setBaru] = useState('');
  const [konfirmasi, setKonfirmasi] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) {
      setLama('');
      setBaru('');
      setKonfirmasi('');
    }
  }, [visible]);

  const handleGanti = async () => {
    if (!lama || baru.length < 8) {
      Message.warning('Frasa sandi baru minimal 8 karakter.');
      return;
    }
    if (baru !== konfirmasi) {
      Message.warning('Konfirmasi frasa sandi baru tidak cocok.');
      return;
    }
    setSaving(true);
    try {
      const res = await callApi<{ ok?: boolean; pesan?: string }>('/passphrase', {
        method: 'POST',
        body: JSON.stringify({ lama, baru }),
      });
      if (!res.ok) {
        Message.error(res.pesan || 'Gagal mengganti frasa sandi master.');
        return;
      }
      Message.success('Frasa sandi master diperbarui. Silakan buka Brankas dengan frasa baru.');
      onClose();
      onChanged();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      title='Ganti Frasa Sandi Master'
      okText='Simpan Frasa Baru'
      cancelText='Batal'
      confirmLoading={saving}
      onOk={() => void handleGanti()}
      onCancel={onClose}
      style={{ width: 'min(440px, 94vw)' }}
      unmountOnExit
    >
      <div className='flex flex-col gap-12px'>
        <div className='text-12px text-t-secondary'>
          Seluruh isi Brankas akan dienkripsi ulang dengan frasa baru, lalu sesi UI &amp; agen dikunci otomatis.
        </div>
        <div>
          <div className='text-12px text-t-secondary mb-4px'>Frasa Sandi Lama</div>
          <Input.Password value={lama} onChange={setLama} placeholder='Masukkan frasa saat ini' />
        </div>
        <div>
          <div className='text-12px text-t-secondary mb-4px'>Frasa Sandi Baru (min. 8 karakter)</div>
          <Input.Password value={baru} onChange={setBaru} placeholder='Masukkan frasa sandi baru' />
        </div>
        <div>
          <div className='text-12px text-t-secondary mb-4px'>Ulangi Frasa Sandi Baru</div>
          <Input.Password
            value={konfirmasi}
            onChange={setKonfirmasi}
            placeholder='Ketik ulang frasa baru'
            onPressEnter={() => void handleGanti()}
          />
        </div>
      </div>
    </Modal>
  );
};

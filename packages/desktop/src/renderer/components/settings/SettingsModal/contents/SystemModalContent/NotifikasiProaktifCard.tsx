import React, { useCallback, useEffect, useState } from 'react';
import { Button, Input, Message, Switch, Tag } from '@arco-design/web-react';
import { Remind } from '@icon-park/react';
import { isElectronDesktop } from '@/renderer/utils/platform';

type StatusNotif = {
  aktif: boolean;
  adaTelegram: boolean;
  tokenMask: string;
  telegramChatId: string;
  webhookUrl: string;
  kirimSaatSelesai: boolean;
  kirimRingkasanPagi: boolean;
  terakhirKirim: number | null;
  terakhirStatus: string | null;
};

const NotifikasiProaktifCard: React.FC = () => {
  const isElectron = isElectronDesktop();
  const [status, setStatus] = useState<StatusNotif | null>(null);
  const [aktif, setAktif] = useState(false);
  const [telegramToken, setTelegramToken] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [kirimSaatSelesai, setKirimSaatSelesai] = useState(true);
  const [kirimRingkasanPagi, setKirimRingkasanPagi] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [izinBrowser, setIzinBrowser] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );

  const muatStatus = useCallback(async () => {
    try {
      const res = await fetch('/notifikasi-api/status', { credentials: 'include' });
      if (!res.ok) return;
      const data = (await res.json()) as StatusNotif;
      setStatus(data);
      setAktif(Boolean(data.aktif));
      setTelegramChatId(data.telegramChatId || '');
      setWebhookUrl(data.webhookUrl || '');
      setKirimSaatSelesai(data.kirimSaatSelesai !== false);
      setKirimRingkasanPagi(data.kirimRingkasanPagi !== false);
    } catch {
      // Abaikan bila server belum di-restart pasca update
    }
  }, []);

  useEffect(() => {
    if (!isElectron) {
      void muatStatus();
    }
  }, [isElectron, muatStatus]);

  if (isElectron) return null;

  const aktifkanNotifHp = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      Message.warning('Browser ini tidak mendukung Notifikasi Web.');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setIzinBrowser(perm);
      if (perm !== 'granted') {
        Message.warning('Izin notifikasi belum diberikan. Aktifkan di pengaturan situs Chrome.');
        return;
      }
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification('Sorbit', {
          body: 'Notifikasi HP aktif! Sorbit siap memberi kabar saat agen selesai.',
          icon: './pwa/icon-192.png',
          badge: './pwa/icon-192.png',
        });
      } else {
        const notif = new Notification('Sorbit', { body: 'Notifikasi browser aktif!' });
        notif.addEventListener('click', () => notif.close());
      }
      Message.success('Notifikasi HP aktif & tes terkirim.');
    } catch {
      Message.error('Gagal mengaktifkan notifikasi HP (pastikan membuka Sorbit lewat HTTPS).');
    }
  };

  const simpanPengaturan = async () => {
    setSaving(true);
    try {
      const res = await fetch('/notifikasi-api/simpan', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          aktif,
          telegramToken: telegramToken.trim() || undefined,
          telegramChatId: telegramChatId.trim(),
          webhookUrl: webhookUrl.trim(),
          kirimSaatSelesai,
          kirimRingkasanPagi,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        Message.error(
          data.error === 'WEBHOOK_HARUS_HTTPS_PUBLIK'
            ? 'URL Webhook harus memakai HTTPS publik.'
            : 'Gagal menyimpan pengaturan notifikasi.'
        );
        return;
      }
      setTelegramToken('');
      Message.success('Pengaturan notifikasi proaktif disimpan.');
      await muatStatus();
    } catch {
      Message.error('Gagal menghubungi server notifikasi.');
    } finally {
      setSaving(false);
    }
  };

  const tesKirim = async () => {
    setTesting(true);
    try {
      const res = await fetch('/notifikasi-api/kirim', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          judul: 'Sorbit — Tes Notifikasi',
          pesan: 'Halo Bos! Notifikasi proaktif Telegram/Webhook Sorbit sudah terhubung.',
          uji: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; galat?: string; kanal?: string[] };
      if (res.ok && data.ok) {
        Message.success(`Berhasil terkirim ke: ${(data.kanal || []).join(', ')}`);
      } else {
        Message.error(data.galat || 'Gagal mengirim notifikasi tes.');
      }
      await muatStatus();
    } catch {
      Message.error('Gagal mengirim notifikasi tes.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className='bg-2 rd-16px px-16px md:px-24px py-16px flex flex-col gap-12px'>
      <div className='flex items-center justify-between gap-8px flex-wrap'>
        <div className='flex items-center gap-8px'>
          <Remind theme='outline' size='18' fill='rgb(var(--primary-6))' />
          <div>
            <div className='text-14px font-600 text-t-primary'>Notifikasi Proaktif (HP & Telegram)</div>
            <div className='text-12px text-t-secondary'>
              HP tetap menerima kabar saat agen selesai atau laporan pagi keluar, meski tab ditutup.
            </div>
          </div>
        </div>
        <Tag color={izinBrowser === 'granted' ? 'green' : 'gray'}>
          HP: {izinBrowser === 'granted' ? 'Aktif' : izinBrowser === 'denied' ? 'Diblokir' : 'Belum diizinkan'}
        </Tag>
      </div>

      <div className='flex items-center justify-between gap-10px px-12px py-10px rd-10px bg-1 border border-solid border-[var(--color-border-2)]'>
        <div className='text-12px text-t-secondary'>
          Notifikasi Chrome Android (lewat Service Worker — bunyi & getar di status bar HP).
        </div>
        <Button size='small' type='primary' onClick={() => void aktifkanNotifHp()}>
          Aktifkan & Tes HP
        </Button>
      </div>

      <div className='flex flex-col gap-10px pt-4px border-t border-solid border-[var(--color-border-2)]'>
        <div className='flex items-center justify-between gap-8px'>
          <div>
            <div className='text-13px font-500 text-t-primary'>Kirim ke Telegram / Webhook saat HP mati</div>
            <div className='text-11px text-t-tertiary'>
              {status?.adaTelegram ? `Token tersimpan (${status.tokenMask})` : 'Opsional — isi Bot Token & Chat ID'}
            </div>
          </div>
          <Switch checked={aktif} onChange={setAktif} />
        </div>

        <div className='grid grid-cols-1 md:grid-cols-2 gap-8px'>
          <Input.Password
            size='small'
            value={telegramToken}
            onChange={setTelegramToken}
            placeholder={status?.adaTelegram ? `Token baru (kosongkan = tetap ${status.tokenMask})` : 'Telegram Bot Token'}
          />
          <Input
            size='small'
            value={telegramChatId}
            onChange={setTelegramChatId}
            placeholder='Telegram Chat ID (contoh: 123456789)'
          />
        </div>

        <Input
          size='small'
          value={webhookUrl}
          onChange={setWebhookUrl}
          placeholder='Opsional: URL Webhook HTTPS (Discord / ntfy / custom)'
        />

        <div className='flex flex-wrap items-center gap-16px text-12px text-t-secondary'>
          <label className='inline-flex items-center gap-6px cursor-pointer'>
            <Switch size='small' checked={kirimSaatSelesai} onChange={setKirimSaatSelesai} />
            <span>Kirim saat agen selesai</span>
          </label>
          <label className='inline-flex items-center gap-6px cursor-pointer'>
            <Switch size='small' checked={kirimRingkasanPagi} onChange={setKirimRingkasanPagi} />
            <span>Kirim ringkasan harian / Auto-Distill</span>
          </label>
        </div>

        <div className='flex items-center justify-between gap-8px flex-wrap'>
          <span className='text-11px text-t-tertiary'>
            {status?.terakhirStatus ? `Status terakhir: ${status.terakhirStatus}` : 'Belum pernah mengirim tes.'}
          </span>
          <div className='flex items-center gap-8px'>
            <Button size='small' type='secondary' loading={testing} onClick={() => void tesKirim()}>
              Tes Kirim
            </Button>
            <Button size='small' type='primary' loading={saving} onClick={() => void simpanPengaturan()}>
              Simpan
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default NotifikasiProaktifCard;

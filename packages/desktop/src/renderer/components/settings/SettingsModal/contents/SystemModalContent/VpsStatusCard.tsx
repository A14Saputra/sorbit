/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Kartu "Status VPS" untuk Pengaturan → Sistem.
 *
 * Datanya ditulis ke berkas statis `status-vps.json` oleh timer systemd
 * (`sorbit-status.timer`, tiap menit) lalu dibaca lewat fetch. Tidak perlu
 * mengubah atau me-restart server web.
 *
 * Hanya tampil di peramban (WebUI): aplikasi desktop tidak punya berkas itu.
 */

import { isElectronDesktop } from '@/renderer/utils/platform';
import { Button } from '@arco-design/web-react';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import PreferenceRow from './PreferenceRow';

type Layanan = { id: string; unit: string; aktif: boolean; keadaan: string };

type StatusVps = {
  waktu: string;
  epoch_ms: number;
  uptime_detik: number;
  memori: { total_mb: number; tersedia_mb: number; terpakai_persen: number | null };
  layanan: Layanan[];
};

const NAMA_LAYANAN: Record<string, string> = {
  'sorbit-web': 'settings.vpsStatus.serviceWeb',
  brankas: 'settings.vpsStatus.serviceBrankas',
  '9router': 'settings.vpsStatus.serviceRouter',
  peramban: 'settings.vpsStatus.servicePeramban',
  gateway: 'settings.vpsStatus.serviceGateway',
};

function formatDurasi(detik: number): string {
  const hari = Math.floor(detik / 86400);
  const jam = Math.floor((detik % 86400) / 3600);
  const menit = Math.floor((detik % 3600) / 60);
  return `${hari} hr ${jam} j ${menit} m`;
}

const VpsStatusCard: React.FC = () => {
  const { t } = useTranslation();
  const [status, setStatus] = useState<StatusVps | null>(null);
  const [memuat, setMemuat] = useState(false);
  const [gagal, setGagal] = useState(false);
  const desktop = isElectronDesktop();

  const muat = useCallback(async () => {
    if (desktop) return;
    setMemuat(true);
    setGagal(false);
    try {
      const res = await fetch(`/status-vps.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as StatusVps;
      if (!data || !Array.isArray(data.layanan)) throw new Error('bentuk data salah');
      setStatus(data);
    } catch {
      setGagal(true);
    } finally {
      setMemuat(false);
    }
  }, [desktop]);

  useEffect(() => {
    void muat();
  }, [muat]);

  if (desktop) return null;

  return (
    <div className='px-[12px] md:px-[32px] py-16px bg-2 rd-16px'>
      <div className='flex items-center justify-between gap-8px mb-8px'>
        <div className='text-14px font-medium text-t-primary'>{t('settings.vpsStatus.title')}</div>
        <Button size='small' type='secondary' loading={memuat} onClick={() => void muat()}>
          {t('settings.vpsStatus.refresh')}
        </Button>
      </div>

      {!status && gagal && <div className='text-13px text-t-tertiary'>{t('settings.vpsStatus.unavailable')}</div>}
      {!status && !gagal && <div className='text-13px text-t-tertiary'>{t('settings.vpsStatus.loading')}</div>}

      {status && (
        <div className='space-y-8px'>
          {status.layanan.map((item) => (
            <PreferenceRow key={item.id} label={t(NAMA_LAYANAN[item.id] ?? item.unit)}>
              <span className='inline-flex items-center gap-6px text-13px'>
                <span
                  className='inline-block size-8px rd-50%'
                  style={{ background: item.aktif ? 'rgb(var(--green-6, 0 180 42))' : 'rgb(var(--red-6, 245 63 63))' }}
                />
                <span className={item.aktif ? 'text-t-primary' : 'text-t-tertiary'}>
                  {item.aktif ? t('settings.vpsStatus.running') : t('settings.vpsStatus.stopped')}
                </span>
              </span>
            </PreferenceRow>
          ))}
          <PreferenceRow
            label={t('settings.vpsStatus.memory')}
            description={
              status.memori.terpakai_persen !== null
                ? `${status.memori.terpakai_persen}% · ${t('settings.vpsStatus.memoryDetail', {
                    free: status.memori.tersedia_mb,
                    total: status.memori.total_mb,
                  })}`
                : undefined
            }
          >
            <span className='text-13px text-t-primary'>{status.memori.tersedia_mb} MB</span>
          </PreferenceRow>
          <PreferenceRow label={t('settings.vpsStatus.uptime')}>
            <span className='text-13px text-t-primary'>{formatDurasi(status.uptime_detik)}</span>
          </PreferenceRow>
        </div>
      )}
    </div>
  );
};

export default VpsStatusCard;

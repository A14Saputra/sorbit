/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Kartu "Cadangan & Pemulihan" di Pengaturan → Sistem (khusus WebUI).
 *
 * Mengunduh salinan utuh basis data SQLite + pengaturan non-rahasia sebagai
 * berkas `.tar.gz`, dan menerima unggahan arsip cadangan ke antrean
 * `.pulihkan-tertunda` agar aman diterapkan saat layanan dimulai ulang.
 */

import { isElectronDesktop } from '@/renderer/utils/platform';
import { Alert, Button, Message, Modal } from '@arco-design/web-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import PreferenceRow from './PreferenceRow';

type StatusCadangan = {
  adaTertunda: boolean;
  ukuranDbBytes: number;
};

function formatMb(bytes: number): string {
  if (!bytes) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const CadanganCard: React.FC = () => {
  const { t } = useTranslation();
  const desktop = isElectronDesktop();
  const [status, setStatus] = useState<StatusCadangan | null>(null);
  const [mengunduh, setMengunduh] = useState(false);
  const [mengunggah, setMengunggah] = useState(false);
  const [membatalkan, setMembatalkan] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const muatStatus = useCallback(async () => {
    if (desktop) return;
    try {
      const r = await fetch(`/cadangan-api/status?t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) return;
      const data = (await r.json()) as StatusCadangan;
      setStatus(data);
    } catch {
      /* abaikan bila jaringan terputus sementara */
    }
  }, [desktop]);

  useEffect(() => {
    void muatStatus();
  }, [muatStatus]);

  const tanganiUnduh = useCallback(async () => {
    setMengunduh(true);
    try {
      const r = await fetch(`/cadangan-api/unduh?t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const blob = await r.blob();
      const disp = r.headers.get('content-disposition') || '';
      const cocok = /filename="([^"]+)"/.exec(disp);
      const nama = cocok?.[1] || `sorbit-cadangan-${new Date().toISOString().slice(0, 10)}.tar.gz`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nama;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      Message.success(t('settings.backup.downloadSuccess'));
    } catch {
      Message.error(t('settings.backup.downloadFailed'));
    } finally {
      setMengunduh(false);
    }
  }, [t]);

  const tanganiPilihBerkas = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const berkas = e.target.files?.[0];
      e.target.value = '';
      if (!berkas) return;

      Modal.confirm({
        title: t('settings.backup.restoreConfirmTitle'),
        content: t('settings.backup.restoreConfirmContent', { name: berkas.name }),
        okButtonProps: { status: 'warning' },
        onOk: async () => {
          setMengunggah(true);
          try {
            const buf = await berkas.arrayBuffer();
            const r = await fetch('/cadangan-api/pulihkan', {
              method: 'POST',
              headers: { 'content-type': 'application/gzip' },
              body: buf,
            });
            if (!r.ok) {
              const err = (await r.json().catch(() => ({}))) as { error?: string };
              throw new Error(err.error || String(r.status));
            }
            Message.success(t('settings.backup.restoreQueued'));
            await muatStatus();
          } catch (galat) {
            const pesan = galat instanceof Error ? galat.message : '';
            Message.error(pesan ? `${t('settings.backup.restoreFailed')}: ${pesan}` : t('settings.backup.restoreFailed'));
          } finally {
            setMengunggah(false);
          }
        },
      });
    },
    [muatStatus, t]
  );

  const tanganiBatal = useCallback(async () => {
    setMembatalkan(true);
    try {
      const r = await fetch('/cadangan-api/batal', { method: 'POST' });
      if (!r.ok) throw new Error(String(r.status));
      Message.success(t('settings.backup.cancelSuccess'));
      await muatStatus();
    } catch {
      Message.error(t('settings.backup.cancelFailed'));
    } finally {
      setMembatalkan(false);
    }
  }, [muatStatus, t]);

  if (desktop) return null;

  return (
    <div className='px-[12px] md:px-[32px] py-16px bg-2 rd-16px space-y-8px'>
      <div className='text-14px font-medium text-t-primary'>{t('settings.backup.title')}</div>

      <PreferenceRow
        label={t('settings.backup.downloadLabel')}
        description={
          status?.ukuranDbBytes
            ? `${t('settings.backup.downloadDesc')} (${formatMb(status.ukuranDbBytes)})`
            : t('settings.backup.downloadDesc')
        }
      >
        <Button size='small' type='primary' loading={mengunduh} onClick={() => void tanganiUnduh()}>
          {t('settings.backup.downloadButton')}
        </Button>
      </PreferenceRow>

      <PreferenceRow label={t('settings.backup.restoreLabel')} description={t('settings.backup.restoreDesc')}>
        <>
          <input
            ref={inputRef}
            type='file'
            accept='.tar.gz,.tgz,application/gzip'
            className='hidden'
            onChange={tanganiPilihBerkas}
          />
          <Button size='small' type='secondary' loading={mengunggah} onClick={() => inputRef.current?.click()}>
            {t('settings.backup.restoreButton')}
          </Button>
        </>
      </PreferenceRow>

      {status?.adaTertunda && (
        <Alert
          type='warning'
          content={
            <div className='flex flex-wrap items-center justify-between gap-8px'>
              <span className='text-13px'>{t('settings.backup.pendingNotice')}</span>
              <Button size='mini' type='secondary' loading={membatalkan} onClick={() => void tanganiBatal()}>
                {t('common.cancel')}
              </Button>
            </div>
          }
        />
      )}
    </div>
  );
};

export default CadanganCard;

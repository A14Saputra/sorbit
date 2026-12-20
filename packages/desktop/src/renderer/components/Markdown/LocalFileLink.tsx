/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Button, Message, Tooltip } from '@arco-design/web-react';
import { Copy } from '@icon-park/react';
import { iconColors } from '@/renderer/styles/colors';
import { copyText } from '@/renderer/utils/ui/clipboard';
import { useTranslation } from 'react-i18next';
import type { LocalFileLinkReference } from './markdownUtils';

type LocalFileLinkProps = {
  reference: LocalFileLinkReference;
  children?: React.ReactNode;
  onOpen?: (path: string, reference?: LocalFileLinkReference) => void | Promise<void>;
};

const KARTU_EKSTENSI = new Set([
  '.docx',
  '.doc',
  '.pdf',
  '.xlsx',
  '.xls',
  '.pptx',
  '.ppt',
  '.zip',
  '.tar',
  '.gz',
  '.csv',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.mp3',
  '.wav',
  '.mp4',
  '.webm',
  '.html',
]);

type InfoBerkas = {
  ok?: boolean;
  ukuran?: number;
  dapatPratinjau?: boolean;
};

const infoCache = new Map<string, InfoBerkas | null>();

function formatUkuran(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ambilEkstensi(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop() || '';
  const idx = base.lastIndexOf('.');
  return idx >= 0 ? base.slice(idx).toLowerCase() : '';
}

function jalurWebUnduhDidukung(filePath: string): boolean {
  const isElectron =
    typeof window !== 'undefined' && Boolean((window as unknown as { electronAPI?: unknown }).electronAPI);
  return (
    !isElectron &&
    (/^\/home\/[^/]+\/(?:proyek|catatan-bos|\.sorbit\/unduh)\//.test(filePath) || filePath.startsWith('/tmp/aionui/'))
  );
}

const DownloadSvg: React.FC = () => (
  <svg width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' aria-hidden='true'>
    <path d='M12 4v11m0 0-4-4m4 4 4-4' strokeLinecap='round' strokeLinejoin='round' />
    <path d='M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2' strokeLinecap='round' strokeLinejoin='round' />
  </svg>
);

const EyeSvg: React.FC = () => (
  <svg width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' aria-hidden='true'>
    <path d='M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z' strokeLinecap='round' strokeLinejoin='round' />
    <circle cx='12' cy='12' r='2.5' />
  </svg>
);

const FileBadgeSvg: React.FC = () => (
  <svg width='15' height='15' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' aria-hidden='true'>
    <path d='M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z' strokeLinejoin='round' />
    <path d='M14 3v5h5' strokeLinejoin='round' />
  </svg>
);

const LocalFileLink: React.FC<LocalFileLinkProps> = ({ reference, children, onOpen }) => {
  const { t } = useTranslation();
  const { filePath, line, rawReference } = reference;
  const fallbackLabel = filePath.split(/[\\/]/).pop() || filePath;
  const label = children || fallbackLabel;
  const textLabel =
    React.Children.toArray(children)
      .map((child) => (typeof child === 'string' || typeof child === 'number' ? String(child) : ''))
      .join('') || fallbackLabel;
  const locationLabel =
    line == null
      ? null
      : `L${line}${reference.endLine == null ? (reference.column == null ? '' : `:${reference.column}`) : `-L${reference.endLine}`}`;
  const canOpen = Boolean(onOpen);

  const ekstensi = ambilEkstensi(filePath);
  const tampilKartuUnduh = line == null && KARTU_EKSTENSI.has(ekstensi) && jalurWebUnduhDidukung(filePath);
  const [info, setInfo] = useState<InfoBerkas | null>(() => infoCache.get(filePath) ?? null);

  useEffect(() => {
    if (!tampilKartuUnduh) return;
    if (infoCache.has(filePath)) {
      setInfo(infoCache.get(filePath) ?? null);
      return;
    }
    let aktif = true;
    void fetch(`/berkas-api/info?path=${encodeURIComponent(filePath)}`, { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: InfoBerkas | null) => {
        const valid = data?.ok ? data : null;
        infoCache.set(filePath, valid);
        if (aktif) setInfo(valid);
      })
      .catch(() => {
        infoCache.set(filePath, null);
      });
    return () => {
      aktif = false;
    };
  }, [filePath, tampilKartuUnduh]);

  const handleOpen = useCallback(
    (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      if (onOpen) {
        void onOpen(filePath, reference);
      }
    },
    [filePath, onOpen, reference]
  );

  const handleCopy = useCallback(
    (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      copyText(rawReference).catch(() => {
        Message.error(t('common.copyFailed'));
      });
    },
    [rawReference, t]
  );

  const handleDownload = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const url = `/berkas-api/unduh?path=${encodeURIComponent(filePath)}`;
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    [filePath]
  );

  const handleInlinePreview = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const url = `/berkas-api/unduh?path=${encodeURIComponent(filePath)}&inline=1`;
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    [filePath]
  );

  if (tampilKartuUnduh) {
    const extLabel = ekstensi.replace(/^\./, '').toUpperCase() || 'FILE';
    return (
      <span
        className='inline-flex flex-wrap items-center gap-8px my-4px px-10px py-7px rd-10px bg-fill-2 border border-solid border-[var(--color-border-2)] max-w-full align-middle'
        data-local-file-path={filePath}
        data-testid='sorbit-file-card'
        title={rawReference}
      >
        <span className='inline-flex items-center gap-6px min-w-0 max-w-full'>
          <span className='inline-flex items-center justify-center w-26px h-26px rd-8px bg-fill-3 text-[rgb(var(--primary-6))] shrink-0'>
            <FileBadgeSvg />
          </span>
          <span className='flex flex-col min-w-0 leading-tight'>
            {canOpen ? (
              <Button
                type='text'
                size='mini'
                aria-label={textLabel}
                className='!p-0 !h-auto text-left text-13px font-600 text-t-primary truncate max-w-220px'
                onClick={handleOpen}
              >
                {label}
              </Button>
            ) : (
              <span className='text-13px font-600 text-t-primary truncate max-w-220px'>{label}</span>
            )}
            <span className='text-11px text-t-tertiary'>
              {extLabel}
              {typeof info?.ukuran === 'number' ? ` · ${formatUkuran(info.ukuran)}` : ''}
            </span>
          </span>
        </span>
        <span className='inline-flex items-center gap-4px ms-auto shrink-0'>
          <button
            type='button'
            aria-label={`Unduh ${textLabel}`}
            className='inline-flex items-center gap-4px px-9px py-4px rd-999px border-none cursor-pointer text-12px font-500 text-white'
            style={{ backgroundColor: 'rgb(var(--primary-6))' }}
            onClick={handleDownload}
          >
            <DownloadSvg />
            <span>Unduh</span>
          </button>
          {info?.dapatPratinjau && (
            <button
              type='button'
              aria-label={`Pratinjau ${textLabel}`}
              className='inline-flex items-center gap-4px px-8px py-4px rd-999px border border-solid border-[var(--color-border-2)] bg-fill-1 cursor-pointer text-12px text-t-primary'
              onClick={handleInlinePreview}
            >
              <EyeSvg />
              <span>Lihat</span>
            </button>
          )}
          <Tooltip content={t('common.copy', { defaultValue: 'Copy' })}>
            <Button
              aria-label={t('common.copy', { defaultValue: 'Copy' })}
              type='text'
              size='mini'
              className='markdown-local-file-copy !p-1px !w-22px !h-22px flex-shrink-0'
              icon={<Copy theme='outline' size='14' fill={iconColors.secondary} />}
              onClick={handleCopy}
            />
          </Tooltip>
        </span>
      </span>
    );
  }

  const content = (
    <span className='inline-flex items-center gap-4px max-w-full'>
      <span className='truncate'>{label}</span>
      {locationLabel && (
        <span className='flex-shrink-0 rd-4px bg-fill-2 px-4px text-11px font-mono text-t-secondary'>
          {locationLabel}
        </span>
      )}
    </span>
  );

  return (
    <span
      className='inline-flex items-center gap-2px max-w-full align-baseline'
      data-local-file-path={filePath}
      data-local-file-line={line}
      title={rawReference}
    >
      {canOpen ? (
        <Button
          type='text'
          size='mini'
          aria-label={locationLabel ? `${textLabel} ${locationLabel}` : textLabel}
          className='markdown-local-file-link !px-6px !py-2px !h-auto !leading-normal !align-baseline max-w-full !rd-6px'
          onClick={handleOpen}
        >
          {content}
        </Button>
      ) : (
        <span className='markdown-local-file-link inline-flex items-center gap-4px max-w-full'>{content}</span>
      )}
      <Tooltip content={t('common.copy', { defaultValue: 'Copy' })}>
        <Button
          aria-label={t('common.copy', { defaultValue: 'Copy' })}
          type='text'
          size='mini'
          className='markdown-local-file-copy !p-1px !w-20px !h-20px flex-shrink-0'
          icon={<Copy theme='outline' size='14' fill={iconColors.secondary} />}
          onClick={handleCopy}
        />
      </Tooltip>
    </span>
  );
};

export default LocalFileLink;

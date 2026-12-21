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
  '.apk',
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
        data-local-file-path={filePath}
        data-testid='sorbit-file-card'
        title={rawReference}
        style={{
          display: 'inline-flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '8px',
          margin: '4px 2px',
          padding: '6px 10px',
          borderRadius: '10px',
          backgroundColor: 'rgba(148, 163, 184, 0.12)',
          border: '1px solid rgba(148, 163, 184, 0.24)',
          maxWidth: '100%',
          boxSizing: 'border-box',
          verticalAlign: 'middle',
          lineHeight: 1.3,
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '7px',
            minWidth: 0,
            maxWidth: '100%',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '26px',
              height: '26px',
              borderRadius: '7px',
              backgroundColor: 'var(--sorbit-accent-bg, rgba(139, 92, 246, 0.16))',
              color: 'var(--sorbit-accent-text, #c4b5fd)',
              flexShrink: 0,
            }}
          >
            <FileBadgeSvg />
          </span>
          <span style={{ display: 'inline-flex', flexDirection: 'column', minWidth: 0, lineHeight: 1.25 }}>
            {canOpen ? (
              <button
                type='button'
                aria-label={textLabel}
                onClick={(e) => handleOpen(e.nativeEvent)}
                style={{
                  padding: 0,
                  margin: 0,
                  border: 'none',
                  background: 'transparent',
                  color: 'inherit',
                  font: 'inherit',
                  fontSize: '13px',
                  fontWeight: 600,
                  textAlign: 'left',
                  cursor: 'pointer',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  maxWidth: '210px',
                }}
              >
                {label}
              </button>
            ) : (
              <span
                style={{
                  fontSize: '13px',
                  fontWeight: 600,
                  color: 'inherit',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  maxWidth: '210px',
                }}
              >
                {label}
              </span>
            )}
            <span style={{ fontSize: '11px', opacity: 0.72 }}>
              {extLabel}
              {typeof info?.ukuran === 'number' ? ` · ${formatUkuran(info.ukuran)}` : ''}
            </span>
          </span>
        </span>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            marginInlineStart: 'auto',
            flexShrink: 0,
          }}
        >
          <button
            type='button'
            aria-label={`Unduh ${textLabel}`}
            onClick={handleDownload}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 10px',
              borderRadius: '999px',
              border: 'none',
              backgroundColor: '#4f46e5',
              color: '#ffffff',
              fontSize: '12px',
              fontWeight: 600,
              lineHeight: 1.3,
              cursor: 'pointer',
            }}
          >
            <DownloadSvg />
            <span>Unduh</span>
          </button>
          {info?.dapatPratinjau && (
            <button
              type='button'
              aria-label={`Pratinjau ${textLabel}`}
              onClick={handleInlinePreview}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '4px 9px',
                borderRadius: '999px',
                border: '1px solid rgba(148, 163, 184, 0.35)',
                backgroundColor: 'rgba(148, 163, 184, 0.14)',
                color: 'inherit',
                fontSize: '12px',
                fontWeight: 500,
                lineHeight: 1.3,
                cursor: 'pointer',
              }}
            >
              <EyeSvg />
              <span>Lihat</span>
            </button>
          )}
          <Tooltip content={t('common.copy', { defaultValue: 'Copy' })}>
            <button
              type='button'
              aria-label={t('common.copy', { defaultValue: 'Copy' })}
              className='markdown-local-file-copy'
              onClick={(e) => handleCopy(e.nativeEvent)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '24px',
                height: '24px',
                padding: 0,
                border: 'none',
                borderRadius: '6px',
                background: 'transparent',
                color: 'inherit',
                opacity: 0.72,
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              <Copy theme='outline' size='14' fill='currentColor' />
            </button>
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

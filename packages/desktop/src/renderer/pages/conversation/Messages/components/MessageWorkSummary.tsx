/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Satu kartu ringkas per giliran (gaya Antigravity / Codex / Claude Code):
 * seluruh pemikiran, langkah alat, diff berkas, dan catatan sela dalam 1 giliran
 * menyatu dalam 1 baris ringkas yang bisa dibuka-tutup kapan saja.
 */

import type { IMessageAcpToolCall, IMessageText, IMessageThinking, TMessage } from '@/common/chat/chatLib';
import type { NormalizedToolCall, ToolMessage } from '@/common/chat/normalizeToolCall';
import { hasRunningToolMessages, normalizeToolMessages } from '@/common/chat/normalizeToolCall';
import FileChangesPanel, { type FileChangeItem } from '@/renderer/components/base/FileChangesPanel';
import { usePreviewLauncher } from '@/renderer/hooks/file/usePreviewLauncher';
import { diffColors } from '@/renderer/styles/colors';
import { extractContentFromDiff, type FileChangeInfo } from '@/renderer/utils/file/diffUtils';
import { collectTurnFileChanges, pulihkanBerkas, type RawDiffSource } from '@/renderer/utils/file/fileRollback';
import { getFileTypeInfo } from '@/renderer/utils/file/fileType';
import { Message, Modal, Spin } from '@arco-design/web-react';
import { Checklist, Right, Undo } from '@icon-park/react';
import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import MessageAcpToolCall from '../acp/MessageAcpToolCall';
import MessageFileChanges from '../MessageFileChanges';
import MessageThinking from './MessageThinking';
import { ToolItemDetail } from './MessageToolGroupSummary';
import './MessageToolGroupSummary.css';

export type WorkSummaryEntry =
  | { kind: 'message'; message: TMessage }
  | { kind: 'acp_diff'; message: IMessageAcpToolCall }
  | { kind: 'file_changes'; id: string; diffs: FileChangeInfo[] }
  | { kind: 'note'; message: IMessageText };

type WorkBlock =
  | { kind: 'thinking'; message: IMessageThinking }
  | { kind: 'tools'; key: string; items: NormalizedToolCall[] }
  | { kind: 'acp_diff'; message: IMessageAcpToolCall }
  | { kind: 'file_changes'; id: string; diffs: FileChangeInfo[] }
  | { kind: 'note'; message: IMessageText };

const formatDuration = (ms: number, secondUnit: string, minuteUnit: string): string => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}${secondUnit}`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}${minuteUnit} ${seconds % 60}${secondUnit}`;
};

function countDiffFiles(entry: WorkSummaryEntry): number {
  if (entry.kind === 'file_changes') return entry.diffs.length;
  if (entry.kind === 'acp_diff') {
    const content = entry.message.content?.update?.content;
    if (!Array.isArray(content)) return 1;
    const count = content.filter((c) => c?.type === 'diff').length;
    return count > 0 ? count : 1;
  }
  return 0;
}

const MessageWorkSummary: React.FC<{
  messages: TMessage[];
  entries?: WorkSummaryEntry[];
}> = ({ messages, entries }) => {
  const { t } = useTranslation();
  const { launchPreview } = usePreviewLauncher();

  const normalizedEntries = useMemo<WorkSummaryEntry[]>(() => {
    if (entries && entries.length > 0) return entries;
    return messages.map((message) => ({ kind: 'message', message }));
  }, [entries, messages]);

  const turnDiffSummary = useMemo(() => {
    const sources: RawDiffSource[] = [];
    for (const entry of normalizedEntries) {
      if (entry.kind === 'acp_diff') {
        const content = entry.message.content?.update?.content;
        if (Array.isArray(content)) {
          sources.push({ kind: 'acp_diff', acpItems: content });
        }
      } else if (entry.kind === 'file_changes') {
        sources.push({ kind: 'file_changes', fileChanges: entry.diffs });
      }
    }
    return collectTurnFileChanges(sources);
  }, [normalizedEntries]);

  const [diffExpanded, setDiffExpanded] = useState(false);
  const [undonePaths, setUndonePaths] = useState<Set<string>>(() => new Set());
  const [undoingPaths, setUndoingPaths] = useState<Set<string>>(() => new Set());

  const runRollbackItems = useCallback(
    async (targets: typeof turnDiffSummary.items) => {
      if (targets.length === 0) return;
      const targetPaths = targets.map((item) => item.path);
      setUndoingPaths((prev) => new Set([...prev, ...targetPaths]));
      try {
        const result = await pulihkanBerkas(
          targets.map((item) => ({
            path: item.path,
            oldText: item.oldText,
            wasCreated: item.wasCreated,
          }))
        );
        if (result.dipulihkan.length > 0) {
          setUndonePaths((prev) => new Set([...prev, ...result.dipulihkan]));
        }
        if (result.ok) {
          Message.success(
            result.dipulihkan.length === 1
              ? `Berkas ${targets[0]?.fileName ?? ''} berhasil dikembalikan.`
              : `${result.dipulihkan.length} berkas berhasil dikembalikan.`
          );
        } else if (result.dipulihkan.length > 0 && result.gagal.length > 0) {
          Message.warning(
            `${result.dipulihkan.length} berkas dikembalikan, ${result.gagal.length} gagal (${result.gagal[0]?.alasan}).`
          );
        } else {
          Message.error(result.error || result.gagal[0]?.alasan || 'Gagal mengembalikan berkas.');
        }
      } finally {
        setUndoingPaths((prev) => {
          const next = new Set(prev);
          for (const p of targetPaths) next.delete(p);
          return next;
        });
      }
    },
    []
  );

  const confirmAndUndo = useCallback(
    (targets: typeof turnDiffSummary.items) => {
      const remaining = targets.filter((item) => !undonePaths.has(item.path));
      if (remaining.length === 0) return;
      const names = remaining.map((item) => item.fileName).join(', ');
      Modal.confirm({
        title: remaining.length === 1 ? 'Kembalikan 1 berkas?' : `Kembalikan ${remaining.length} berkas?`,
        content: `Perubahan pada ${names} akan dikembalikan ke kondisi sebelum giliran ini (salinan cadangan otomatis disimpan di ~/.sorbit/rollback-snapshots).`,
        okText: 'Kembalikan',
        cancelText: 'Batal',
        okButtonProps: { status: 'warning' },
        onOk: () => runRollbackItems(remaining),
      });
    },
    [runRollbackItems, undonePaths]
  );

  const handleTurnFileClick = useCallback(
    (file: FileChangeItem) => {
      const match = turnDiffSummary.items.find((item) => item.path === file.fullPath);
      if (!match) return;
      const { contentType, editable, language } = getFileTypeInfo(match.fileName);
      void launchPreview({
        relativePath: match.path,
        file_name: match.fileName,
        contentType,
        editable,
        language,
        fallbackContent: editable ? extractContentFromDiff(match.diff) : undefined,
        diffContent: match.diff,
      });
    },
    [launchPreview, turnDiffSummary.items]
  );

  const handleTurnDiffClick = useCallback(
    (file: FileChangeItem) => {
      const match = turnDiffSummary.items.find((item) => item.path === file.fullPath);
      if (!match) return;
      void launchPreview({
        file_name: match.fileName,
        contentType: 'diff',
        editable: false,
        language: 'diff',
        diffContent: match.diff,
      });
    },
    [launchPreview, turnDiffSummary.items]
  );

  const panelFiles = useMemo<FileChangeItem[]>(
    () =>
      turnDiffSummary.items.map((item) => ({
        file_name: item.fileName,
        fullPath: item.path,
        insertions: item.insertions,
        deletions: item.deletions,
      })),
    [turnDiffSummary.items]
  );

  const allUndone = turnDiffSummary.items.length > 0 && turnDiffSummary.items.every((item) => undonePaths.has(item.path));
  const anyUndoing = turnDiffSummary.items.some((item) => undoingPaths.has(item.path));

  const blocks = useMemo<WorkBlock[]>(() => {
    const result: WorkBlock[] = [];
    let buffer: ToolMessage[] = [];
    const flush = () => {
      if (buffer.length === 0) return;
      result.push({ kind: 'tools', key: `tools-${buffer[0].id}`, items: normalizeToolMessages(buffer) });
      buffer = [];
    };

    for (const entry of normalizedEntries) {
      if (entry.kind === 'acp_diff') {
        flush();
        result.push({ kind: 'acp_diff', message: entry.message });
        continue;
      }
      if (entry.kind === 'file_changes') {
        flush();
        result.push({ kind: 'file_changes', id: entry.id, diffs: entry.diffs });
        continue;
      }
      if (entry.kind === 'note') {
        flush();
        result.push({ kind: 'note', message: entry.message });
        continue;
      }
      const message = entry.message;
      if (message.type === 'thinking') {
        flush();
        result.push({ kind: 'thinking', message });
        continue;
      }
      buffer.push(message as ToolMessage);
    }
    flush();
    return result;
  }, [normalizedEntries]);

  const thinkingMessages = useMemo(
    () =>
      normalizedEntries
        .filter((e): e is { kind: 'message'; message: IMessageThinking } => e.kind === 'message' && e.message.type === 'thinking')
        .map((e) => e.message),
    [normalizedEntries]
  );

  const toolMessages = useMemo(
    () =>
      normalizedEntries
        .filter(
          (e): e is { kind: 'message'; message: ToolMessage } | { kind: 'acp_diff'; message: IMessageAcpToolCall } =>
            e.kind === 'acp_diff' || (e.kind === 'message' && e.message.type !== 'thinking')
        )
        .map((e) => e.message as ToolMessage),
    [normalizedEntries]
  );

  const diffFileCount = useMemo(
    () => normalizedEntries.reduce((total, entry) => total + countDiffFiles(entry), 0),
    [normalizedEntries]
  );

  const toolCount = useMemo(
    () =>
      blocks.reduce((total, block) => {
        if (block.kind === 'tools') return total + block.items.length;
        if (block.kind === 'acp_diff') return total + 1;
        if (block.kind === 'file_changes') return total + Math.max(1, block.diffs.length);
        return total;
      }, 0),
    [blocks]
  );

  // Nama langkah terbaru yang sedang dikerjakan (tampil di 1 baris header saat live)
  const activeStepPreview = useMemo(() => {
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      const b = blocks[i];
      if (b.kind === 'tools' && b.items.length > 0) {
        const last = b.items[b.items.length - 1];
        return last.name || last.description || '';
      }
      if (b.kind === 'acp_diff') {
        return b.message.content?.update?.title || 'Mengubah berkas';
      }
      if (b.kind === 'file_changes' && b.diffs.length > 0) {
        return b.diffs[b.diffs.length - 1]?.file_name || 'Menulis berkas';
      }
    }
    return '';
  }, [blocks]);

  const thinkingLive = thinkingMessages.some((message) => message.content.status !== 'done');
  const toolsLive = hasRunningToolMessages(toolMessages);
  const live = thinkingLive || toolsLive;

  // Default selalu 1 baris ringkas (gaya Antigravity / Codex / Claude Code):
  // tidak pernah membanjiri layar, cukup ketuk 1x untuk membuka detail lengkap.
  const [expanded, setExpanded] = useState(false);

  const durationMs = thinkingMessages.reduce((total, message) => {
    const value = message.content.duration ?? (message.content as { duration_ms?: number }).duration_ms ?? 0;
    return total + (typeof value === 'number' ? value : 0);
  }, 0);

  const secondUnit = t('common.unit.second_short', { defaultValue: 's' });
  const minuteUnit = t('common.unit.minute_short', { defaultValue: 'm' });

  const parts: string[] = [
    live
      ? t('conversation.thinking.label', { defaultValue: 'Bekerja' })
      : t('conversation.work.summary', { defaultValue: 'Pemikiran & langkah' }),
  ];
  if (toolCount > 0) parts.push(live ? `${toolCount} langkah` : String(toolCount));
  if (diffFileCount > 0) parts.push(`${diffFileCount} berkas`);
  if (durationMs > 0) parts.push(formatDuration(durationMs, secondUnit, minuteUnit));

  return (
    <div className='tool-group-summary' data-testid='work-summary-card'>
      <div
        role='button'
        tabIndex={0}
        aria-expanded={expanded}
        className='tool-group-summary__header'
        onClick={() => setExpanded((value) => !value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setExpanded((value) => !value);
          }
        }}
      >
        <span className='tool-group-summary__icon'>
          {live ? <Spin size={12} /> : <Checklist theme='outline' size='14' />}
        </span>
        <span className='tool-group-summary__label'>{parts.join(' · ')}</span>
        {live && !expanded && activeStepPreview && (
          <span className='tool-group-summary__preview'>· {activeStepPreview}</span>
        )}
        <span className={`tool-group-summary__arrow${expanded ? ' tool-group-summary__arrow--open' : ''}`}>
          <Right theme='outline' size='12' />
        </span>
      </div>
      {expanded && (
        <div className='tool-group-summary__body'>
          {blocks.map((block) => {
            if (block.kind === 'thinking') {
              return <MessageThinking key={block.message.id} message={block.message} bare />;
            }
            if (block.kind === 'tools') {
              return (
                <React.Fragment key={block.key}>
                  {block.items.map((item) => (
                    <ToolItemDetail key={item.key} item={item} />
                  ))}
                </React.Fragment>
              );
            }
            if (block.kind === 'acp_diff') {
              return <MessageAcpToolCall key={block.message.id} message={block.message} />;
            }
            if (block.kind === 'file_changes') {
              return <MessageFileChanges key={block.id} diffsChanges={block.diffs} />;
            }
            return (
              <div key={block.message.id} className='tool-group-summary__note'>
                {block.message.content.content}
              </div>
            );
          })}
        </div>
      )}
      {!live && turnDiffSummary.items.length > 0 && (
        <div
          className='mt-6px rd-10px border border-solid border-[var(--color-border-2)] overflow-hidden'
          style={{ background: 'var(--dialog-fill-0, var(--color-fill-2))' }}
          data-testid='work-summary-diff-bar'
        >
          <div className='flex items-center justify-between gap-8px px-10px py-7px'>
            <button
              type='button'
              className='flex items-center gap-6px min-w-0 bg-transparent border-none p-0 cursor-pointer text-left'
              style={{ appearance: 'none', WebkitAppearance: 'none', color: 'var(--color-text-1)' }}
              onClick={() => setDiffExpanded((v) => !v)}
              data-testid='work-summary-diff-toggle'
            >
              <span
                className='w-7px h-7px rd-full shrink-0'
                style={{ backgroundColor: allUndone ? 'var(--color-text-3)' : diffColors.addition }}
              />
              <span className='text-12px font-600 text-t-primary truncate'>
                {turnDiffSummary.items.length} berkas diubah
              </span>
              {(turnDiffSummary.totalInsertions > 0 || turnDiffSummary.totalDeletions > 0) && (
                <span className='inline-flex items-center gap-4px text-11px font-mono font-600 shrink-0'>
                  {turnDiffSummary.totalInsertions > 0 && (
                    <span style={{ color: diffColors.addition }}>+{turnDiffSummary.totalInsertions}</span>
                  )}
                  {turnDiffSummary.totalDeletions > 0 && (
                    <span style={{ color: diffColors.deletion }}>-{turnDiffSummary.totalDeletions}</span>
                  )}
                </span>
              )}
            </button>

            <div className='flex items-center gap-6px shrink-0'>
              <button
                type='button'
                className='px-8px h-24px rd-6px text-11px font-500 border border-solid border-[var(--color-border-2)] bg-transparent text-t-secondary hover:text-t-primary hover:bg-fill-3 cursor-pointer'
                style={{ appearance: 'none', WebkitAppearance: 'none' }}
                onClick={() => setDiffExpanded((v) => !v)}
              >
                {diffExpanded ? 'Tutup Diff' : 'Lihat Diff'}
              </button>
              <button
                type='button'
                disabled={allUndone || anyUndoing}
                data-testid='work-summary-undo-all-btn'
                className='inline-flex items-center gap-4px px-8px h-24px rd-6px text-11px font-600 border border-solid cursor-pointer disabled:opacity-55 disabled:cursor-default'
                style={{
                  appearance: 'none',
                  WebkitAppearance: 'none',
                  background: allUndone
                    ? 'var(--color-fill-2)'
                    : 'var(--sorbit-accent-bg, rgba(139, 92, 246, 0.16))',
                  borderColor: allUndone
                    ? 'var(--color-border-2)'
                    : 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.42))',
                  color: allUndone ? 'var(--color-text-3)' : 'var(--sorbit-accent-text, rgb(var(--primary-6)))',
                }}
                onClick={() => confirmAndUndo(turnDiffSummary.items)}
              >
                <Undo theme='outline' size='12' fill='currentColor' />
                <span>{allUndone ? 'Dikembalikan ✓' : anyUndoing ? 'Memulihkan...' : 'Undo'}</span>
              </button>
            </div>
          </div>

          {diffExpanded && (
            <div className='border-t border-solid border-[var(--color-border-2)]'>
              <FileChangesPanel
                title={`${panelFiles.length} berkas diubah`}
                files={panelFiles}
                defaultExpanded
                onFileClick={handleTurnFileClick}
                onDiffClick={handleTurnDiffClick}
                onUndoClick={(file) => {
                  const found = turnDiffSummary.items.find((item) => item.path === file.fullPath);
                  if (found) confirmAndUndo([found]);
                }}
                undonePaths={undonePaths}
                undoingPaths={undoingPaths}
                className='!border-none !rounded-0'
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default React.memo(MessageWorkSummary);

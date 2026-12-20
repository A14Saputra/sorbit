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
import type { FileChangeInfo } from '@/renderer/utils/file/diffUtils';
import { Spin } from '@arco-design/web-react';
import { Checklist, Right } from '@icon-park/react';
import React, { useMemo, useState } from 'react';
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

  const normalizedEntries = useMemo<WorkSummaryEntry[]>(() => {
    if (entries && entries.length > 0) return entries;
    return messages.map((message) => ({ kind: 'message', message }));
  }, [entries, messages]);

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
    </div>
  );
};

export default React.memo(MessageWorkSummary);

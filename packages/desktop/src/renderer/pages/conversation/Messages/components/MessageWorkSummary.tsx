/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Satu kartu ringkas untuk seluruh blok pemikiran dan langkah alat pada satu
 * giliran jawaban (gaya Antigravity): "Pemikiran & langkah · 12 · 34s".
 */

import type { IMessageThinking, TMessage } from '@/common/chat/chatLib';
import type { NormalizedToolCall, ToolMessage } from '@/common/chat/normalizeToolCall';
import { hasRunningToolMessages, normalizeToolMessages } from '@/common/chat/normalizeToolCall';
import { Spin } from '@arco-design/web-react';
import { Checklist, Right } from '@icon-park/react';
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import MessageThinking from './MessageThinking';
import { ToolItemDetail } from './MessageToolGroupSummary';
import './MessageToolGroupSummary.css';

type WorkBlock =
  | { kind: 'thinking'; message: IMessageThinking }
  | { kind: 'tools'; key: string; items: NormalizedToolCall[] };

const formatDuration = (ms: number, secondUnit: string, minuteUnit: string): string => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}${secondUnit}`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}${minuteUnit} ${seconds % 60}${secondUnit}`;
};

const MessageWorkSummary: React.FC<{ messages: TMessage[] }> = ({ messages }) => {
  const { t } = useTranslation();

  // Urutan asli dipertahankan: pemikiran dan kelompok langkah tetap berselang-seling
  // seperti saat agen bekerja, hanya bingkainya yang menjadi satu kartu.
  const blocks = useMemo<WorkBlock[]>(() => {
    const result: WorkBlock[] = [];
    let buffer: ToolMessage[] = [];
    const flush = () => {
      if (buffer.length === 0) return;
      result.push({ kind: 'tools', key: `tools-${buffer[0].id}`, items: normalizeToolMessages(buffer) });
      buffer = [];
    };
    for (const message of messages) {
      if (message.type === 'thinking') {
        flush();
        result.push({ kind: 'thinking', message });
        continue;
      }
      buffer.push(message as ToolMessage);
    }
    flush();
    return result;
  }, [messages]);

  const thinkingMessages = useMemo(
    () => messages.filter((message): message is IMessageThinking => message.type === 'thinking'),
    [messages]
  );
  const toolMessages = useMemo(() => messages.filter((message) => message.type !== 'thinking') as ToolMessage[], [messages]);

  const toolCount = useMemo(
    () => blocks.reduce((total, block) => total + (block.kind === 'tools' ? block.items.length : 0), 0),
    [blocks]
  );

  const thinkingLive = thinkingMessages.some((message) => message.content.status !== 'done');
  const toolsLive = hasRunningToolMessages(toolMessages);
  const live = thinkingLive || toolsLive;

  const [expanded, setExpanded] = useState(live);
  useEffect(() => {
    if (live) setExpanded(true);
  }, [live]);

  const durationMs = thinkingMessages.reduce((total, message) => {
    const value = message.content.duration ?? (message.content as { duration_ms?: number }).duration_ms ?? 0;
    return total + (typeof value === 'number' ? value : 0);
  }, 0);

  const secondUnit = t('common.unit.second_short', { defaultValue: 's' });
  const minuteUnit = t('common.unit.minute_short', { defaultValue: 'm' });

  const parts: string[] = [
    live
      ? t('conversation.thinking.label', { defaultValue: 'Memikir...' })
      : t('conversation.work.summary', { defaultValue: 'Pemikiran & langkah' }),
  ];
  if (toolCount > 0) parts.push(String(toolCount));
  if (durationMs > 0) parts.push(formatDuration(durationMs, secondUnit, minuteUnit));

  return (
    <div className='tool-group-summary'>
      <div className='tool-group-summary__header' onClick={() => setExpanded((value) => !value)}>
        <span className='tool-group-summary__icon'>{live ? <Spin size={12} /> : <Checklist theme='outline' size='14' />}</span>
        <span className='tool-group-summary__label'>{parts.join(' · ')}</span>
        <span className={`tool-group-summary__arrow${expanded ? ' tool-group-summary__arrow--open' : ''}`}>
          <Right theme='outline' size='12' />
        </span>
      </div>
      {expanded && (
        <div className='tool-group-summary__body'>
          {blocks.map((block) =>
            block.kind === 'thinking' ? (
              <MessageThinking key={block.message.id} message={block.message} bare />
            ) : (
              <React.Fragment key={block.key}>
                {block.items.map((item) => (
                  <ToolItemDetail key={item.key} item={item} />
                ))}
              </React.Fragment>
            )
          )}
        </div>
      )}
    </div>
  );
};

export default React.memo(MessageWorkSummary);

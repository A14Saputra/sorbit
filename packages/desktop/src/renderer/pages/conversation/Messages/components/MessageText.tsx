/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IMessageText } from '@/common/chat/chatLib';
import { parseFileMarker, resolveMessageFilePath } from './fileMarker';
import SessionMentionAction from './SessionMentionAction';
import { parseSessionMessageBlock, parseSessionsBlock } from './sessionMarkers';
import { useConversationContextSafe } from '@/renderer/hooks/context/ConversationContext';
import { useLayoutContext } from '@/renderer/hooks/context/LayoutContext';
import { useLocalFilePreview } from '@/renderer/pages/conversation/Preview/hooks/useLocalFilePreview';
import { iconColors } from '@/renderer/styles/colors';
import { Alert, Dropdown, Menu, Message, Tooltip } from '@arco-design/web-react';
import { Checklist, Copy, Notebook } from '@icon-park/react';
import classNames from 'classnames';
import React, { useEffect, useMemo, useState } from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { copyText } from '@/renderer/utils/ui/clipboard';
import CollapsibleContent from '@renderer/components/chat/CollapsibleContent';
import FilePreview from '@renderer/components/media/FilePreview';
import HorizontalFileList from '@renderer/components/media/HorizontalFileList';
import MarkdownView from '@renderer/components/Markdown';
import { stripThinkTags, hasThinkTags } from '@renderer/utils/chat/thinkTagFilter';
import { buildTurnClipboardText } from '@renderer/utils/chat/turnCopy';
import { stripSkillSuggest, hasSkillSuggest } from '@renderer/utils/chat/skillSuggestParser';
import { parseMemoryBlock } from '@/renderer/utils/chat/sorbitMemory';
import { extractPlanModeMessage } from '@/renderer/utils/chat/planMode';
import { buildReplyExcerpt, parseReplyQuoteMessage } from '@/renderer/utils/chat/replyQuote';
import {
  extractDecisionCard,
  extractQuickReplies,
  stripDecisionBlock,
} from '@/renderer/utils/chat/quickReplies';
import DecisionCard from './DecisionCard';
import SwipeToReplyWrapper from './SwipeToReplyWrapper';
import {
  getActiveReadAloudId,
  isReadAloudSupported,
  subscribeReadAloud,
  toggleReadAloud,
} from '@/renderer/utils/chat/readAloud';
import {
  downloadMarkdownFile,
  downloadPrintableHtmlFile,
  shareMessageContent,
} from '@/renderer/utils/chat/exportMessage';
import { emitter } from '@/renderer/utils/emitter';
import SaveToMemoryModal from '@/renderer/components/chat/SaveToMemoryModal';
import SaveAsTaskModal from '@/renderer/components/chat/SaveAsTaskModal';
import { isForkEnabled } from '@/common/chat/forkConversation';
import { useForkConversation } from '@/renderer/hooks/chat/useForkConversation';
import ForkBranchIcon from '@renderer/components/base/ForkBranchIcon';

/**
 * Format a timestamp for message display.
 * Today: "HH:mm", older: "MM-DD HH:mm".
 */
export const formatMessageTime = (timestamp: number): string => {
  const date = new Date(timestamp);
  const now = new Date();
  const hours = date.getHours().toString().padStart(2, '0');
  const minutes = date.getMinutes().toString().padStart(2, '0');
  const time = `${hours}:${minutes}`;

  if (
    date.getFullYear() !== now.getFullYear() ||
    date.getMonth() !== now.getMonth() ||
    date.getDate() !== now.getDate()
  ) {
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    return `${month}-${day} ${time}`;
  }
  return time;
};
import MessageCronBadge from './MessageCronBadge';
import { resolveAgentLogo, useAgentLogos } from '@/renderer/utils/model/agentLogo';
import TeammateMessageAvatar from './TeammateMessageAvatar';
import { useTeammateColor } from '@/renderer/pages/team/identity/TeamIdentityContext';

const CODE_STYLE = { marginTop: 4, marginBlock: 4 };

type TeamContextResetNotice = {
  kind: 'context_reset';
  member_name: string;
  runtime_status: 'ready' | 'failed';
};

export const parseTeamContextResetNotice = (content: string): TeamContextResetNotice | null => {
  try {
    const value = JSON.parse(content) as Record<string, unknown>;
    if (
      value.kind === 'context_reset' &&
      typeof value.member_name === 'string' &&
      (value.runtime_status === 'ready' || value.runtime_status === 'failed')
    ) {
      return value as TeamContextResetNotice;
    }
  } catch {
    // Ordinary teammate/system text is not a semantic notice.
  }
  return null;
};

const useFormatContent = (content: string) => {
  return useMemo(() => {
    try {
      const json = JSON.parse(content);
      const isJson = typeof json === 'object';
      return {
        json: isJson,
        data: isJson ? json : content,
      };
    } catch {
      return { data: content };
    }
  }, [content]);
};

const MemoryBadgeInner: React.FC<{
  sources: Array<{ path: string; label: string }>;
  isUserMessage: boolean;
}> = ({ sources, isUserMessage }) => {
  const navigate = useNavigate();
  const bukaCatatan = (jalur: string) => {
    void navigate(`/catatan?path=${encodeURIComponent(jalur)}`);
  };

  const badge = (
    <button
      type='button'
      className={classNames(
        'mb-4px inline-flex items-center gap-4px px-8px py-2px rd-999px text-11px text-t-secondary select-none border-none cursor-pointer hover:bg-fill-3 active:bg-fill-4 transition-colors',
        { 'self-end': isUserMessage }
      )}
      style={{ background: 'var(--color-fill-2)' }}
      data-testid='message-memory-badge'
      onClick={sources.length === 1 ? () => bukaCatatan(sources[0].path) : undefined}
    >
      <Notebook theme='outline' size='12' fill='currentColor' />
      <span>{sources.length === 1 ? `Memori: ${sources[0].label}` : `Memori: ${sources.length} catatan`}</span>
    </button>
  );

  if (sources.length === 1) {
    return <Tooltip content={`Buka catatan: ${sources[0].label}`}>{badge}</Tooltip>;
  }

  return (
    <Dropdown
      trigger='click'
      position={isUserMessage ? 'br' : 'bl'}
      droplist={
        <Menu>
          {sources.map((s) => (
            <Menu.Item key={s.path} onClick={() => bukaCatatan(s.path)}>
              <div className='flex items-center gap-6px text-12px'>
                <Notebook theme='outline' size='13' fill='currentColor' />
                <span>{s.label}</span>
              </div>
            </Menu.Item>
          ))}
        </Menu>
      }
    >
      {badge}
    </Dropdown>
  );
};

const MemorySourcesBadge: React.FC<{
  sources: Array<{ path: string; label: string }>;
  isUserMessage: boolean;
}> = ({ sources, isUserMessage }) => {
  const inRouter = useInRouterContext();
  if (sources.length === 0) return null;
  if (!inRouter) {
    return (
      <div
        className={classNames(
          'mb-4px inline-flex items-center gap-4px px-8px py-2px rd-999px text-11px text-t-secondary select-none',
          { 'self-end': isUserMessage }
        )}
        style={{ background: 'var(--color-fill-2)' }}
        data-testid='message-memory-badge'
      >
        <Notebook theme='outline' size='12' fill='currentColor' />
        <span>{sources.length === 1 ? `Memori: ${sources[0].label}` : `Memori: ${sources.length} catatan`}</span>
      </div>
    );
  }
  return <MemoryBadgeInner sources={sources} isUserMessage={isUserMessage} />;
};

const MessageText: React.FC<{
  message: IMessageText;
  showCopyRow?: boolean;
  isLastMessage?: boolean;
  hasForkAnchor?: boolean;
  /** All text segments of this message's turn, in order — the copy button
   * copies the whole reply, not just the segment it happens to sit on. */
  turnTexts?: string[];
}> = ({ message, showCopyRow = true, isLastMessage = false, hasForkAnchor = false, turnTexts }) => {
  const logos = useAgentLogos();
  // Filter think tags from content before rendering
  // 在渲染前过滤 think 标签
  const contentToRender = useMemo(() => {
    let content = message.content.content;
    if (typeof content === 'string') {
      if (hasThinkTags(content)) {
        content = stripThinkTags(content);
      }
      // Strip any inline [SKILL_SUGGEST] blocks (now handled via separate skill_suggest message type)
      if (hasSkillSuggest(content)) {
        content = stripSkillSuggest(content);
      }
      return content;
    }
    return content;
  }, [message.content.content]);

  const { t } = useTranslation();
  const [showCopyAlert, setShowCopyAlert] = useState(false);
  const [memoryModalOpen, setMemoryModalOpen] = useState(false);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [sentQuickReplyId, setSentQuickReplyId] = useState<string | null>(null);
  const [activeSpeechId, setActiveSpeechId] = useState<string | null>(() => getActiveReadAloudId());

  useEffect(() => subscribeReadAloud(setActiveSpeechId), []);
  const isUserMessage = message.position === 'right';
  // Delivered-but-not-yet-consumed marker for messages sent mid-turn to a
  // supporting backend (claude/codex). The message already reached the
  // server (it's rendered); this only answers "has the agent picked it up
  // yet" — an IM delivered/read style badge, never a ghost/dashed bubble.
  const isPendingDelivery = isUserMessage && message.status === 'pending';
  const isTeammateMessage = message.position === 'left' && message.content.teammateMessage === true;
  const senderName = message.content.senderName;
  const senderAgentType = message.content.senderAgentType;
  const senderConversationId = message.content.senderConversationId;
  const { text, files } = useMemo(
    () => parseFileMarker(contentToRender, isUserMessage),
    [contentToRender, isUserMessage]
  );
  // Cross-session markers. Both live on USER messages: the sender-side
  // `[[AION_SESSIONS]]` block is appended to the user's own message, and a
  // delivery is persisted as a user message too. Not parsing them would show
  // raw marker text in a bubble.
  const { text: textWithoutMentions, sessions: mentionedSessions } = useMemo(
    () => (isUserMessage ? parseSessionsBlock(text) : { text, sessions: [] }),
    [isUserMessage, text]
  );
  const { text: textWithoutDelivery, source: deliverySource } = useMemo(
    () => (isUserMessage ? parseSessionMessageBlock(textWithoutMentions) : { text: textWithoutMentions, source: null }),
    [isUserMessage, textWithoutMentions]
  );
  const { text: textWithoutMemory, sources: memorySources } = useMemo(
    () => (isUserMessage ? parseMemoryBlock(textWithoutDelivery) : { text: textWithoutDelivery, sources: [] }),
    [isUserMessage, textWithoutDelivery]
  );
  const { isPlanMode: isPlanModeMessage, cleanText: textAfterPlanMode } = useMemo(
    () => (isUserMessage ? extractPlanModeMessage(textWithoutMemory) : { isPlanMode: false, cleanText: textWithoutMemory }),
    [isUserMessage, textWithoutMemory]
  );
  const { quote: userReplyQuote, bodyText: visibleText } = useMemo(
    () => (isUserMessage ? parseReplyQuoteMessage(textAfterPlanMode) : { quote: null, bodyText: textAfterPlanMode }),
    [isUserMessage, textAfterPlanMode]
  );
  const contextResetNotice = useMemo(
    () => (isTeammateMessage && senderName === 'team_system' ? parseTeamContextResetNotice(text) : null),
    [isTeammateMessage, senderName, text]
  );
  const rawAssistantOrUserText = contextResetNotice
    ? t(
        contextResetNotice.runtime_status === 'ready'
          ? 'team.systemNotice.contextResetSuccess'
          : 'team.systemNotice.contextResetRuntimeFailed',
        { memberName: contextResetNotice.member_name }
      )
    : visibleText;
  const renderedText = useMemo(
    () => (!isUserMessage && !contextResetNotice ? stripDecisionBlock(rawAssistantOrUserText) : rawAssistantOrUserText),
    [contextResetNotice, isUserMessage, rawAssistantOrUserText]
  );
  const { data, json } = useFormatContent(renderedText);
  const shouldRenderPlainText = isUserMessage || Boolean(contextResetNotice);
  const conversationContext = useConversationContextSafe();
  const forkConversation = useForkConversation(conversationContext?.conversation_id);
  const layout = useLayoutContext();
  const isMobile = layout?.isMobile ?? false;
  const handleLocalFileLink = useLocalFilePreview(conversationContext?.workspace);
  const resolvedFiles = useMemo(
    () => files.map((file_path) => resolveMessageFilePath(file_path, conversationContext?.workspace)),
    [conversationContext?.workspace, files]
  );

  const decisionCard = useMemo(() => {
    if (!isLastMessage || !showCopyRow || isUserMessage || contextResetNotice || json) {
      return null;
    }
    const sourceText = turnTexts?.length ? buildTurnClipboardText(turnTexts) : rawAssistantOrUserText;
    return extractDecisionCard(sourceText);
  }, [contextResetNotice, isLastMessage, isUserMessage, json, rawAssistantOrUserText, showCopyRow, turnTexts]);

  const quickReplies = useMemo(() => {
    if (decisionCard || !isLastMessage || !showCopyRow || isUserMessage || contextResetNotice || json) {
      return [];
    }
    const sourceText = turnTexts?.length ? buildTurnClipboardText(turnTexts) : rawAssistantOrUserText;
    return extractQuickReplies(sourceText);
  }, [contextResetNotice, decisionCard, isLastMessage, isUserMessage, json, rawAssistantOrUserText, showCopyRow, turnTexts]);

  // 过滤空内容，避免渲染空DOM
  if (!message.content.content || (typeof message.content.content === 'string' && !message.content.content.trim())) {
    return null;
  }

  const getMessageActionText = () => {
    const baseText = shouldRenderPlainText ? renderedText : json ? JSON.stringify(data, null, 2) : renderedText;
    return turnTexts?.length ? buildTurnClipboardText(turnTexts) : baseText;
  };

  const handleCopy = () => {
    const baseText = shouldRenderPlainText ? renderedText : json ? JSON.stringify(data, null, 2) : renderedText;
    const fileList = files.length ? `Files:\n${files.map((path) => `- ${path}`).join('\n')}\n\n` : '';
    // An AI turn split by tool calls / thinking stores several text messages;
    // the row sits on the last one but must copy the whole reply.
    const textToCopy = turnTexts?.length ? buildTurnClipboardText(turnTexts) : fileList + baseText;
    copyText(textToCopy)
      .then(() => {
        setShowCopyAlert(true);
        setTimeout(() => setShowCopyAlert(false), 2000);
      })
      .catch(() => {
        Message.error(t('common.copyFailed'));
      });
  };

  const copyButton = (
    <Tooltip content={t('common.copy', { defaultValue: 'Copy' })}>
      <div
        className='p-4px rd-4px cursor-pointer hover:bg-3 transition-colors opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto'
        onClick={handleCopy}
        style={{ lineHeight: 0 }}
      >
        <Copy theme='outline' size='16' fill={iconColors.secondary} />
      </div>
    </Tooltip>
  );

  const isSpeakingThis = activeSpeechId === message.id;
  const canReadAloud = !isUserMessage && !contextResetNotice && isReadAloudSupported();

  const handleToggleReadAloud = () => {
    const started = toggleReadAloud(message.id, getMessageActionText());
    if (!started && !isSpeakingThis) {
      Message.warning('Fitur bacakan belum didukung di peramban ini.');
    }
  };

  const readAloudSvg = isSpeakingThis ? (
    <svg width='14' height='14' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
      <rect x='6' y='6' width='12' height='12' rx='2' fill='currentColor' />
    </svg>
  ) : (
    <svg width='14' height='14' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
      <path
        d='M11 5L6 9H3v6h3l5 4V5z'
        stroke='currentColor'
        strokeWidth='1.8'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
      <path
        d='M15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13'
        stroke='currentColor'
        strokeWidth='1.8'
        strokeLinecap='round'
      />
    </svg>
  );

  const readAloudButton = canReadAloud ? (
    <Tooltip content={isSpeakingThis ? 'Hentikan suara' : 'Bacakan jawaban'}>
      <div
        className={classNames(
          'p-4px rd-4px cursor-pointer hover:bg-3 transition-colors focus-within:opacity-100 focus-within:pointer-events-auto',
          isSpeakingThis
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto'
        )}
        onClick={handleToggleReadAloud}
        style={{
          lineHeight: 0,
          color: isSpeakingThis ? 'rgb(var(--primary-6))' : iconColors.secondary,
        }}
        data-testid='message-read-aloud-button'
      >
        {readAloudSvg}
      </div>
    </Tooltip>
  ) : null;

  const handleShareMessage = async () => {
    try {
      const outcome = await shareMessageContent(getMessageActionText());
      if (outcome === 'copied') {
        Message.success('Teks disalin — siap ditempel ke WhatsApp/Telegram');
      }
    } catch {
      Message.error('Gagal membagikan pesan.');
    }
  };

  const handleExportMd = () => {
    const file = downloadMarkdownFile(getMessageActionText());
    Message.success(`Mengunduh ${file}`);
  };

  const handleExportHtml = () => {
    const file = downloadPrintableHtmlFile(getMessageActionText());
    Message.success(`Mengunduh ${file} (buka untuk cetak/simpan PDF)`);
  };

  const shareSvg = (
    <svg width='14' height='14' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
      <circle cx='18' cy='5' r='3' stroke='currentColor' strokeWidth='1.8' />
      <circle cx='6' cy='12' r='3' stroke='currentColor' strokeWidth='1.8' />
      <circle cx='18' cy='19' r='3' stroke='currentColor' strokeWidth='1.8' />
      <path d='M8.6 10.7l6.8-4.4M8.6 13.3l6.8 4.4' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' />
    </svg>
  );

  const exportSvg = (
    <svg width='14' height='14' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
      <path d='M12 4v11m0 0-4-4m4 4 4-4' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' />
      <path d='M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' />
    </svg>
  );

  const exportMenu = (
    <Menu>
      <Menu.Item key='md' onClick={handleExportMd}>
        Unduh Markdown (.md)
      </Menu.Item>
      <Menu.Item key='html' onClick={handleExportHtml}>
        Unduh Dokumen Siap Cetak / PDF (.html)
      </Menu.Item>
    </Menu>
  );

  const shareButton = !isUserMessage && !contextResetNotice ? (
    <Tooltip content='Bagikan jawaban'>
      <div
        className='p-4px rd-4px cursor-pointer hover:bg-3 transition-colors opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto'
        onClick={() => void handleShareMessage()}
        style={{ lineHeight: 0, color: iconColors.secondary }}
        data-testid='message-share-button'
      >
        {shareSvg}
      </div>
    </Tooltip>
  ) : null;

  const exportButton = !isUserMessage && !contextResetNotice ? (
    <Dropdown trigger='click' position='bl' droplist={exportMenu}>
      <Tooltip content='Ekspor jawaban'>
        <div
          className='p-4px rd-4px cursor-pointer hover:bg-3 transition-colors opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto'
          style={{ lineHeight: 0, color: iconColors.secondary }}
          data-testid='message-export-button'
        >
          {exportSvg}
        </div>
      </Tooltip>
    </Dropdown>
  ) : null;

  const taskSvg = (
    <svg width='14' height='14' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
      <rect x='3.5' y='3.5' width='17' height='17' rx='4' stroke='currentColor' strokeWidth='1.8' />
      <path d='M8.5 12.2l2.3 2.3 4.8-5' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' />
    </svg>
  );

  const saveTaskButton = !isUserMessage && !contextResetNotice ? (
    <Tooltip content='Jadikan Tugas Harian'>
      <div
        className='p-4px rd-4px cursor-pointer hover:bg-3 transition-colors opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto'
        onClick={() => setTaskModalOpen(true)}
        style={{ lineHeight: 0, color: iconColors.secondary }}
        data-testid='message-save-task-button'
      >
        {taskSvg}
      </div>
    </Tooltip>
  ) : null;

  const saveMemoryButton = !contextResetNotice ? (
    <Tooltip content='Simpan ke Memori'>
      <div
        className='p-4px rd-4px cursor-pointer hover:bg-3 transition-colors opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto'
        onClick={() => setMemoryModalOpen(true)}
        style={{ lineHeight: 0 }}
        data-testid='message-save-memory-button'
      >
        <Notebook theme='outline' size='16' fill={iconColors.secondary} />
      </div>
    </Tooltip>
  ) : null;

  // Fork entry point: only when the agent declares the capability, and only on
  // messages the backend can actually fork at (any message for at_turn/codex,
  // the last message otherwise) — see `isForkEnabled`.
  const showForkButton = isForkEnabled(conversationContext?.forkCapability, {
    isLastMessage,
    hasTurnAnchor: hasForkAnchor,
  });
  const forkButton = showForkButton ? (
    <Tooltip content={t('messages.fork.action')}>
      <div
        className='p-4px rd-4px cursor-pointer hover:bg-3 transition-colors opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto'
        onClick={() => void forkConversation(message.msg_id ?? message.id)}
        style={{ lineHeight: 0 }}
        data-testid='message-fork-button'
      >
        <ForkBranchIcon size={16} fill={iconColors.secondary} />
      </div>
    </Tooltip>
  ) : null;

  const cronMeta = message.content.cronMeta;
  const displaySenderName = senderName === 'team_system' ? t('team.systemNotice.sender') : senderName;
  const fallbackBackendLogo = senderAgentType ? resolveAgentLogo(logos, { backend: senderAgentType }) : null;
  // 团队 teammate 消息：按发送者会话取身份色，做气泡左色条 + 彩色发送者名；非团队场景为 undefined。
  const teammateColor = useTeammateColor(isTeammateMessage ? senderConversationId : undefined);

  const handleReplyMessage = () => {
    const excerpt = buildReplyExcerpt(getMessageActionText());
    if (!excerpt) return;
    emitter.emit('sendbox.reply', {
      messageId: message.id,
      content: excerpt,
      position: message.position || (isUserMessage ? 'right' : 'left'),
      conversationId: conversationContext?.conversation_id,
      senderLabel: isUserMessage ? 'Anda' : displaySenderName || 'Agen',
    });
  };

  const replyArrowSvg = (
    <svg width='14' height='14' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
      <path d='M9 14L4 9L9 4' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' />
      <path
        d='M20 20V13C20 10.7909 18.2091 9 16 9H4'
        stroke='currentColor'
        strokeWidth='2'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  );

  const replyDesktopButton = !contextResetNotice ? (
    <Tooltip content='Balas pesan ini'>
      <div
        className='p-4px rd-4px cursor-pointer hover:bg-3 transition-colors text-t-secondary opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto'
        onClick={handleReplyMessage}
        style={{ lineHeight: 0 }}
        data-testid='message-reply-button'
      >
        {replyArrowSvg}
      </div>
    </Tooltip>
  ) : null;

  return (
    <>
      <SwipeToReplyWrapper
        enabled={isMobile && !contextResetNotice}
        onReply={handleReplyMessage}
        className='min-w-0'
      >
        <div className={classNames('min-w-0 flex flex-col group', isUserMessage ? 'items-end' : 'items-start')}>
        {cronMeta && <MessageCronBadge meta={cronMeta} />}
        {isTeammateMessage && displaySenderName && (
          <div className='flex items-center gap-6px mb-4px'>
            <TeammateMessageAvatar
              senderName={displaySenderName}
              senderConversationId={senderConversationId}
              backendLogo={fallbackBackendLogo}
            />
            <span
              className='text-12px'
              style={teammateColor ? { color: teammateColor } : { color: 'var(--text-secondary)' }}
            >
              {displaySenderName}
            </span>
          </div>
        )}
        {deliverySource && (
          <div
            className={classNames('mb-4px flex items-center gap-4px text-12px text-t-secondary', {
              'self-end': isUserMessage,
            })}
          >
            <SessionMentionAction
              id={deliverySource.fromId}
              name={deliverySource.fromName || deliverySource.fromId}
              label={t('conversation.crossSession.fromBadge', {
                name: deliverySource.fromName || deliverySource.fromId,
                defaultValue: 'From conversation {{name}}',
              })}
            />
            {deliverySource.workspace && deliverySource.workspace !== 'same' && (
              <span
                className='px-4px rounded-4px'
                style={{ background: 'var(--color-fill-2)' }}
                title={deliverySource.workspace}
              >
                {t('conversation.crossSession.otherWorkspace', { defaultValue: 'different workspace' })}
              </span>
            )}
          </div>
        )}
        {mentionedSessions.length > 0 && (
          <div className={classNames('mb-4px flex flex-wrap gap-4px', { 'self-end': isUserMessage })}>
            {mentionedSessions.map((session) => (
              <SessionMentionAction
                key={session.id}
                id={session.id}
                name={session.name}
                label={`@@${session.name}`}
                title={session.workspace}
                chip
              />
            ))}
          </div>
        )}
        <MemorySourcesBadge sources={memorySources} isUserMessage={isUserMessage} />
        {isUserMessage && isPlanModeMessage && (
          <div className='mb-4px self-end'>
            <span
              data-testid='message-plan-mode-badge'
              className='inline-flex items-center gap-4px px-8px py-2px rd-999px text-11px font-600 border border-solid'
              style={{
                background: 'var(--sorbit-accent-bg, rgba(139, 92, 246, 0.16))',
                borderColor: 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.42))',
                color: 'var(--sorbit-accent-text, rgb(var(--primary-6)))',
              }}
            >
              <Checklist theme='outline' size='11' fill='currentColor' />
              <span>Mode Rencana</span>
            </span>
          </div>
        )}
        {files.length > 0 && (
          <div className={classNames('mt-6px min-w-0 max-w-full', { 'self-end': isUserMessage })}>
            {resolvedFiles.length === 1 ? (
              <div className='flex items-center'>
                <FilePreview path={resolvedFiles[0]} onRemove={() => undefined} readonly />
              </div>
            ) : (
              <HorizontalFileList>
                {resolvedFiles.map((path) => (
                  <FilePreview key={path} path={path} onRemove={() => undefined} readonly />
                ))}
              </HorizontalFileList>
            )}
          </div>
        )}
        <div
          className={classNames('min-w-0 [&>p:first-child]:mt-0px [&>p:last-child]:mb-0px', {
            'bg-aou-2 px-14px py-9px sorbit-user-bubble': isUserMessage || cronMeta,
            'bg-3 p-6px md:p-8px': isTeammateMessage,
            'w-full': !(isUserMessage || cronMeta || isTeammateMessage),
          })}
          style={{
            ...(isUserMessage || cronMeta
              ? { borderRadius: '18px 18px 4px 18px', color: 'var(--text-primary)' }
              : isTeammateMessage
                ? {
                    borderRadius: '0 8px 8px 8px',
                    ...(teammateColor ? { borderLeft: `3px solid ${teammateColor}` } : {}),
                  }
                : undefined),
          }}
        >
          {/* JSON 内容使用折叠组件 Use CollapsibleContent for JSON content */}
          {shouldRenderPlainText ? (
            <>
              {isUserMessage && userReplyQuote && (
                <div
                  data-testid='message-reply-quote-card'
                  className='mb-6px px-9px py-6px rd-8px flex items-start gap-8px'
                  style={{
                    background: 'rgba(5, 8, 20, 0.34)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                  }}
                >
                  <span
                    className='self-stretch w-2.5px rd-full shrink-0 my-1px'
                    style={{ background: 'rgb(var(--sorbit-accent-rgb, 139, 92, 246))' }}
                  />
                  <div className='min-w-0 flex-1'>
                    <div
                      className='text-11px font-600 leading-tight truncate'
                      style={{ color: 'var(--sorbit-accent-text, #c4b5fd)' }}
                    >
                      Membalas {userReplyQuote.senderLabel}
                    </div>
                    <div className='mt-2px text-12px opacity-80 line-clamp-2 leading-snug whitespace-pre-wrap [overflow-wrap:anywhere]'>
                      {userReplyQuote.content}
                    </div>
                  </div>
                </div>
              )}
              <div className='whitespace-pre-wrap [overflow-wrap:anywhere]' data-testid='message-text-content'>
                {renderedText}
              </div>
            </>
          ) : json ? (
            <CollapsibleContent maxHeight={200} defaultCollapsed={true}>
              <div data-testid='message-text-content'>
                <MarkdownView
                  codeStyle={CODE_STYLE}
                  onLocalFileLink={handleLocalFileLink}
                >{`\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\``}</MarkdownView>
              </div>
            </CollapsibleContent>
          ) : (
            <div data-testid='message-text-content'>
              <MarkdownView codeStyle={CODE_STYLE} onLocalFileLink={handleLocalFileLink}>
                {data}
              </MarkdownView>
            </div>
          )}
        </div>
        {isPendingDelivery && (
          <div className='text-12px text-t-secondary mt-4px select-none' data-testid='message-status-badge'>
            {t('messages.delivery.pending', { defaultValue: 'Unread' })}
          </div>
        )}
        {decisionCard && (
          <DecisionCard
            card={decisionCard}
            selectedId={sentQuickReplyId}
            onSelect={({ id, value }) => {
              setSentQuickReplyId(id);
              emitter.emit(
                'sendbox.quickReply',
                { text: value, autoSend: true },
                conversationContext?.conversation_id
              );
            }}
          />
        )}
        {quickReplies.length > 0 && (
          <div
            className='mt-8px flex flex-wrap items-center gap-6px max-w-full'
            data-testid='message-quick-replies'
          >
            {quickReplies.map((option) => {
              const isSent = sentQuickReplyId === option.id;
              return (
                <button
                  key={option.id}
                  type='button'
                  disabled={sentQuickReplyId !== null}
                  className='inline-flex items-center px-10px py-5px rd-999px text-12px font-medium cursor-pointer transition-all active:scale-97 disabled:opacity-55 disabled:cursor-default'
                  style={{
                    background: isSent
                      ? 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.24))'
                      : 'var(--color-fill-2)',
                    border: isSent
                      ? '1px solid var(--sorbit-accent-border, rgba(139, 92, 246, 0.44))'
                      : '1px solid var(--color-border-2)',
                    color: 'var(--text-primary)',
                  }}
                  onClick={() => {
                    setSentQuickReplyId(option.id);
                    emitter.emit(
                      'sendbox.quickReply',
                      { text: option.value, autoSend: true },
                      conversationContext?.conversation_id
                    );
                  }}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        )}
        {/* Hover-revealed copy + timestamp row. Mobile has no hover affordance,
            so we drop the row entirely — system-level long-press still copies.
            For AI replies split across several text messages, only the last text
            of the turn shows this row (showCopyRow); user messages always do. */}
        {!isMobile && showCopyRow && (
          <div
            className={classNames('h-32px flex items-center mt-4px gap-8px', {
              'flex-row-reverse': isUserMessage,
            })}
          >
            {replyDesktopButton}
            {copyButton}
            {readAloudButton}
            {shareButton}
            {exportButton}
            {saveTaskButton}
            {saveMemoryButton}
            {forkButton}
            {message.created_at && (
              <span className='text-12px text-t-secondary opacity-0 group-hover:opacity-100 transition-opacity select-none'>
                {formatMessageTime(message.created_at)}
              </span>
            )}
          </div>
        )}
        {isMobile && showCopyRow && !isUserMessage && !contextResetNotice && (
          <div
            className='mt-4px flex items-center gap-4px flex-nowrap overflow-x-auto max-w-full [scrollbar-width:none]'
            data-testid='message-mobile-actions'
          >
            <button
              type='button'
              className='shrink-0 whitespace-nowrap inline-flex items-center gap-4px px-6px py-3px rd-6px text-11px text-t-secondary bg-transparent border-none cursor-pointer opacity-75 active:opacity-100 active:bg-fill-2'
              onClick={handleReplyMessage}
              aria-label='Balas pesan ini'
              data-testid='message-reply-mobile-button'
            >
              {replyArrowSvg}
              <span>Balas</span>
            </button>
            <button
              type='button'
              className='shrink-0 whitespace-nowrap inline-flex items-center gap-4px px-6px py-3px rd-6px text-11px text-t-secondary bg-transparent border-none cursor-pointer opacity-70 active:opacity-100 active:bg-fill-2'
              onClick={() => setMemoryModalOpen(true)}
              aria-label='Simpan ke memori'
              data-testid='message-save-memory-mobile-button'
            >
              <Notebook theme='outline' size='12' fill='currentColor' />
              <span>Memori</span>
            </button>
            {canReadAloud && (
              <button
                type='button'
                className='shrink-0 whitespace-nowrap inline-flex items-center gap-4px px-6px py-3px rd-6px text-11px bg-transparent border-none cursor-pointer active:opacity-100 active:bg-fill-2'
                style={{
                  color: isSpeakingThis ? 'rgb(var(--primary-6))' : 'var(--text-secondary)',
                  opacity: isSpeakingThis ? 1 : 0.7,
                }}
                onClick={handleToggleReadAloud}
                aria-label={isSpeakingThis ? 'Hentikan suara' : 'Bacakan jawaban'}
                data-testid='message-read-aloud-mobile-button'
              >
                {readAloudSvg}
                <span>{isSpeakingThis ? 'Stop' : 'Baca'}</span>
              </button>
            )}
            <button
              type='button'
              className='shrink-0 whitespace-nowrap inline-flex items-center gap-4px px-6px py-3px rd-6px text-11px text-t-secondary bg-transparent border-none cursor-pointer opacity-70 active:opacity-100 active:bg-fill-2'
              onClick={() => setTaskModalOpen(true)}
              aria-label='Tambah ke Tugas Harian'
              data-testid='message-save-task-mobile-button'
            >
              {taskSvg}
              <span>Tugas</span>
            </button>
            <button
              type='button'
              className='shrink-0 whitespace-nowrap inline-flex items-center gap-4px px-6px py-3px rd-6px text-11px text-t-secondary bg-transparent border-none cursor-pointer opacity-70 active:opacity-100 active:bg-fill-2'
              onClick={() => void handleShareMessage()}
              aria-label='Bagikan jawaban'
              data-testid='message-share-mobile-button'
            >
              {shareSvg}
              <span>Bagikan</span>
            </button>
            <Dropdown trigger='click' position='tl' droplist={exportMenu}>
              <button
                type='button'
                className='shrink-0 whitespace-nowrap inline-flex items-center gap-4px px-6px py-3px rd-6px text-11px text-t-secondary bg-transparent border-none cursor-pointer opacity-70 active:opacity-100 active:bg-fill-2'
                aria-label='Ekspor jawaban'
                data-testid='message-export-mobile-button'
              >
                {exportSvg}
                <span>Ekspor</span>
              </button>
            </Dropdown>
          </div>
        )}
        </div>
      </SwipeToReplyWrapper>
      <SaveToMemoryModal
        visible={memoryModalOpen}
        initialText={memoryModalOpen ? getMessageActionText() : ''}
        onClose={() => setMemoryModalOpen(false)}
      />
      <SaveAsTaskModal
        visible={taskModalOpen}
        initialText={taskModalOpen ? getMessageActionText() : ''}
        onClose={() => setTaskModalOpen(false)}
      />
      {showCopyAlert && (
        <Alert
          type='success'
          content={t('messages.copySuccess')}
          showIcon
          className='fixed top-20px left-50% transform -translate-x-50% z-9999 w-max max-w-[80%]'
          style={{ boxShadow: '0px 2px 12px rgba(0,0,0,0.12)' }}
          closable={false}
        />
      )}
    </>
  );
};

export default MessageText;

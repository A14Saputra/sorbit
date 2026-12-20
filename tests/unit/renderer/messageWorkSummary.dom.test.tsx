import React, { type PropsWithChildren } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { IMessageAcpToolCall, IMessageText, IMessageThinking, TMessage } from '@/common/chat/chatLib';
import {
  MessageListLoadingProvider,
  MessageListProvider,
  MessagePaginationProvider,
} from '@/renderer/pages/conversation/Messages/hooks';
import MessageList from '@/renderer/pages/conversation/Messages/MessageList';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
  }),
}));

vi.mock('react-router-dom', () => ({
  useLocation: () => ({ key: 'loc', state: {} }),
}));

vi.mock('@arco-design/web-react', () => ({
  Image: { PreviewGroup: ({ children }: PropsWithChildren) => <>{children}</> },
  Spin: () => <span data-testid='spin' />,
  Typography: { Text: ({ children }: PropsWithChildren) => <span>{children}</span> },
  Button: ({ children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...p}>{children}</button>,
  Tag: ({ children }: PropsWithChildren) => <span>{children}</span>,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessagePermission', () => ({
  default: () => null,
}));

vi.mock('@/renderer/pages/conversation/Messages/acp/MessageAcpPermission', () => ({
  default: () => null,
}));

vi.mock('@/renderer/hooks/context/ConversationContext', () => ({
  useConversationContextSafe: () => ({ conversation_id: 'conv-1', type: 'acp' }),
}));

vi.mock('@/renderer/pages/team/hooks/TeamPermissionContext', () => ({
  useTeamPermission: () => null,
}));

vi.mock('@/renderer/pages/conversation/runtime/useConversationRuntimeView', () => ({
  useConversationRuntimeView: () => ({ isProcessing: false }),
}));

vi.mock('@/renderer/pages/conversation/Messages/artifacts', () => ({
  useConversationArtifacts: () => [],
}));

vi.mock('@/renderer/pages/conversation/Messages/useAutoScroll', () => ({
  useAutoScroll: () => ({
    handleScrollerRef: () => {},
    handleContentRef: () => {},
    handleScroll: () => {},
    handleWheel: () => {},
    handlePointerDown: () => {},
    showScrollButton: false,
    scrollToBottom: () => {},
    scrollElementIntoView: () => {},
    hideScrollButton: () => {},
  }),
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageText', () => ({
  default: ({ message }: { message: IMessageText }) => (
    <div data-testid={`msgtext-${message.id}`}>{message.content.content}</div>
  ),
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageThinking', () => ({
  default: ({ message }: { message: IMessageThinking }) => (
    <div data-testid={`thinking-${message.id}`}>{message.content.content}</div>
  ),
}));

vi.mock('@/renderer/pages/conversation/Messages/acp/MessageAcpToolCall', () => ({
  default: ({ message }: { message: IMessageAcpToolCall }) => (
    <div data-testid={`acp-diff-${message.id}`}>{message.content.update.title}</div>
  ),
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageToolGroupSummary', () => ({
  default: () => null,
  ToolItemDetail: ({ item }: { item: { key: string; name: string } }) => (
    <div data-testid={`tool-${item.key}`}>{item.name}</div>
  ),
}));

vi.mock('@/renderer/pages/conversation/Messages/MessageFileChanges', () => ({
  __esModule: true,
  default: () => <div data-testid='file-changes' />,
  parseDiff: vi.fn(),
}));

vi.mock('@/renderer/pages/conversation/Messages/components/SelectionReplyButton', () => ({
  default: () => null,
}));

vi.mock('@/renderer/pages/conversation/Messages/anchorRail', () => ({
  MessageAnchorRail: () => null,
}));

vi.mock('@/renderer/pages/conversation/Messages/components/MessageTips', () => ({ default: () => null }));
vi.mock('@/renderer/pages/conversation/Messages/components/MessageToolCall', () => ({ default: () => null }));
vi.mock('@/renderer/pages/conversation/Messages/components/MessageToolGroup', () => ({ default: () => null }));
vi.mock('@/renderer/pages/conversation/Messages/components/MessageAgentStatus', () => ({ default: () => null }));
vi.mock('@/renderer/pages/conversation/Messages/components/MessagePlan', () => ({ default: () => null }));
vi.mock('@/renderer/pages/conversation/Messages/components/MessageCronTrigger', () => ({ default: () => null }));
vi.mock('@/renderer/pages/conversation/Messages/components/MessageSkillSuggest', () => ({ default: () => null }));

vi.mock('@icon-park/react', () => ({
  Checklist: () => <span />,
  Down: () => <span />,
  Right: () => <span />,
}));

function Wrapper({ messages, children }: PropsWithChildren<{ messages: TMessage[] }>) {
  return (
    <MessageListLoadingProvider value={false}>
      <MessagePaginationProvider
        value={{ hasMoreBefore: false, isLoadingBefore: false, loadPreviousPage: async () => false, loadAnchorWindow: async () => false }}
      >
        <MessageListProvider value={messages}>{children}</MessageListProvider>
      </MessagePaginationProvider>
    </MessageListLoadingProvider>
  );
}

describe('Single-card WorkSummary per turn (gaya Antigravity/Codex/Claude Code)', () => {
  it('menggabungkan pemikiran, langkah alat, diff berkas, dan teks sela dalam 1 giliran menjadi tepat 1 kartu tertutup', () => {
    const messages: TMessage[] = [
      {
        id: 'u1',
        msg_id: 'u1',
        conversation_id: 'conv-1',
        type: 'text',
        position: 'right',
        content: { content: 'Perbaiki halaman ini' },
        created_at: 1,
      },
      {
        id: 'th1',
        msg_id: 'th1',
        conversation_id: 'conv-1',
        type: 'thinking',
        position: 'left',
        content: { content: 'Menganalisis kode...', status: 'done', duration: 2000 },
        created_at: 2,
      },
      {
        id: 'diff1',
        msg_id: 'diff1',
        conversation_id: 'conv-1',
        type: 'acp_tool_call',
        position: 'left',
        content: {
          session_id: 's1',
          update: {
            tool_call_id: 'tc1',
            kind: 'edit',
            title: 'Edit App.tsx',
            status: 'completed',
            content: [{ type: 'diff', path: '/app/App.tsx', old_text: 'a', new_text: 'b' }],
          },
        },
        created_at: 3,
      } as IMessageAcpToolCall,
      {
        id: 'mid-text',
        msg_id: 'mid-text',
        conversation_id: 'conv-1',
        type: 'text',
        position: 'left',
        content: { content: 'Lanjut cek berkas kedua...' },
        created_at: 4,
      },
      {
        id: 'th2',
        msg_id: 'th2',
        conversation_id: 'conv-1',
        type: 'thinking',
        position: 'left',
        content: { content: 'Memverifikasi perubahan...', status: 'done', duration: 3000 },
        created_at: 5,
      },
      {
        id: 'final-reply',
        msg_id: 'final-reply',
        conversation_id: 'conv-1',
        type: 'text',
        position: 'left',
        content: { content: 'Sudah selesai diperbaiki, Bos!' },
        created_at: 6,
      },
    ];

    render(<MessageList />, {
      wrapper: ({ children }) => <Wrapper messages={messages}>{children}</Wrapper>,
    });

    // Tepat 1 kartu Pemikiran & langkah
    const cards = screen.getAllByTestId('work-summary-card');
    expect(cards).toHaveLength(1);

    // Default tertutup: isi pemikiran & diff tidak membanjiri layar
    expect(screen.queryByTestId('thinking-th1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('acp-diff-diff1')).not.toBeInTheDocument();

    // Jawaban akhir tampil bersih di luar kartu
    expect(screen.getByTestId('msgtext-final-reply')).toHaveTextContent('Sudah selesai diperbaiki, Bos!');
    expect(screen.queryByTestId('msgtext-mid-text')).not.toBeInTheDocument();

    // Ketuk header -> semua detail (pemikiran, diff, catatan sela) terbuka di dalam 1 kartu
    fireEvent.click(screen.getByRole('button', { name: /Pemikiran & langkah/ }));
    expect(screen.getByTestId('thinking-th1')).toBeInTheDocument();
    expect(screen.getByTestId('acp-diff-diff1')).toBeInTheDocument();
    expect(screen.getByText('Lanjut cek berkas kedua...')).toBeInTheDocument();
    expect(screen.getByTestId('thinking-th2')).toBeInTheDocument();
  });
});

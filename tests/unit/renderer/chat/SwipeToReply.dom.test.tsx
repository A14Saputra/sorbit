import { fireEvent, render } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import SwipeToReplyWrapper from '@/renderer/pages/conversation/Messages/components/SwipeToReplyWrapper';
import {
  buildReplyExcerpt,
  formatReplyQuotePrompt,
  parseReplyQuoteMessage,
} from '@/renderer/utils/chat/replyQuote';
import { applyPlanModeDirective, extractPlanModeMessage } from '@/renderer/utils/chat/planMode';

describe('replyQuote formatting & parsing', () => {
  it('cleans markdown and code blocks into a concise excerpt', () => {
    const raw = '### Hasil Audit\nBerikut kodenya:\n```ts\nconst x = 1;\n```\nCek **bagian 2** ya!';
    const excerpt = buildReplyExcerpt(raw);
    expect(excerpt).toContain('Hasil Audit');
    expect(excerpt).toContain('[blok kode]');
    expect(excerpt).toContain('bagian 2');
    expect(excerpt).not.toContain('###');
    expect(excerpt).not.toContain('**');
  });

  it('formats and parses reply quote cleanly with sender label and multiline content', () => {
    const prompt = formatReplyQuotePrompt(
      {
        messageId: 'm1',
        content: 'Baris satu\nBaris dua',
        position: 'left',
        senderLabel: 'Antigravity (Pro)',
      },
      'Bagian nomor 2 ini lanjutkan sekarang ya!'
    );

    expect(prompt).toContain('> [Membalas Antigravity (Pro)]');
    expect(prompt).toContain('> Baris satu');
    expect(prompt).toContain('> Baris dua');

    const parsed = parseReplyQuoteMessage(prompt);
    expect(parsed.quote).toEqual({
      senderLabel: 'Antigravity (Pro)',
      content: 'Baris satu\nBaris dua',
    });
    expect(parsed.bodyText).toBe('Bagian nomor 2 ini lanjutkan sekarang ya!');
  });

  it('composes cleanly with Plan Mode directive wrapping', () => {
    const replyPrompt = formatReplyQuotePrompt(
      { messageId: 'm2', content: 'Rencana migrasi DB', position: 'left', senderLabel: 'Hermes' },
      'Tolong evaluasi risikonya dulu'
    );
    const wrapped = applyPlanModeDirective(replyPrompt, true);

    const afterPlan = extractPlanModeMessage(wrapped);
    expect(afterPlan.isPlanMode).toBe(true);

    const afterQuote = parseReplyQuoteMessage(afterPlan.cleanText);
    expect(afterQuote.quote?.senderLabel).toBe('Hermes');
    expect(afterQuote.quote?.content).toBe('Rencana migrasi DB');
    expect(afterQuote.bodyText).toBe('Tolong evaluasi risikonya dulu');
  });
});

describe('SwipeToReplyWrapper touch gesture', () => {
  it('triggers onReply when swiped right past threshold', () => {
    const onReply = vi.fn();
    const { container, getByTestId } = render(
      <SwipeToReplyWrapper enabled onReply={onReply}>
        <div data-testid='bubble'>Pesan agen AI</div>
      </SwipeToReplyWrapper>
    );

    const wrapper = container.firstElementChild as HTMLElement;
    fireEvent.touchStart(wrapper, { touches: [{ clientX: 20, clientY: 100 }] });
    fireEvent.touchMove(wrapper, { touches: [{ clientX: 115, clientY: 104 }] });

    expect(getByTestId('swipe-reply-indicator')).toBeInTheDocument();

    fireEvent.touchEnd(wrapper);
    expect(onReply).toHaveBeenCalledTimes(1);
  });

  it('does not trigger onReply on vertical scroll or left swipe', () => {
    const onReply = vi.fn();
    const { container } = render(
      <SwipeToReplyWrapper enabled onReply={onReply}>
        <div>Pesan agen AI</div>
      </SwipeToReplyWrapper>
    );

    const wrapper = container.firstElementChild as HTMLElement;
    // Scroll vertikal
    fireEvent.touchStart(wrapper, { touches: [{ clientX: 40, clientY: 100 }] });
    fireEvent.touchMove(wrapper, { touches: [{ clientX: 52, clientY: 180 }] });
    fireEvent.touchEnd(wrapper);

    // Geser ke kiri
    fireEvent.touchStart(wrapper, { touches: [{ clientX: 140, clientY: 100 }] });
    fireEvent.touchMove(wrapper, { touches: [{ clientX: 40, clientY: 102 }] });
    fireEvent.touchEnd(wrapper);

    expect(onReply).not.toHaveBeenCalled();
  });

  it('ignores swipe gestures starting inside <pre> code blocks', () => {
    const onReply = vi.fn();
    const { getByTestId } = render(
      <SwipeToReplyWrapper enabled onReply={onReply}>
        <pre data-testid='code-block'>const longCode = 123;</pre>
      </SwipeToReplyWrapper>
    );

    const pre = getByTestId('code-block');
    fireEvent.touchStart(pre, { touches: [{ clientX: 20, clientY: 100 }] });
    fireEvent.touchMove(pre, { touches: [{ clientX: 130, clientY: 102 }] });
    fireEvent.touchEnd(pre);

    expect(onReply).not.toHaveBeenCalled();
  });
});

import { describe, expect, it } from 'vitest';
import type { TMessage } from '@/common/chat/chatLib';
import { collectTurnFileChanges } from '@/renderer/utils/file/fileRollback';
import { buildCompactCommand, buildHandoffPrompt, DEFAULT_COMPACT_PROMPT } from '@/renderer/utils/chat/contextHandoff';
import { applyPlanModeDirective, extractPlanModeMessage } from '@/renderer/utils/chat/planMode';
import { extractDecisionCard, stripDecisionBlock } from '@/renderer/utils/chat/quickReplies';

describe('#1 Turn file changes + earliest checkpoint deduplication', () => {
  it('preserves earliest oldText when the same file is edited multiple times in 1 turn', () => {
    const summary = collectTurnFileChanges([
      {
        kind: 'acp_diff',
        acpItems: [
          { type: 'diff', path: '/home/ubuntu/proyek/sorbit/a.ts', old_text: 'const a = 1;\n', new_text: 'const a = 2;\n' },
          { type: 'diff', path: '/home/ubuntu/proyek/sorbit/a.ts', old_text: 'const a = 2;\n', new_text: 'const a = 3;\nconst b = 4;\n' },
          { type: 'diff', path: '/home/ubuntu/proyek/sorbit/new.ts', old_text: '', new_text: 'export const ok = true;\n' },
        ],
      },
    ]);

    expect(summary.items).toHaveLength(2);
    expect(summary.items[0].oldText).toBe('const a = 1;\n');
    expect(summary.items[0].wasCreated).toBe(false);
    expect(summary.items[1].wasCreated).toBe(true);
    expect(summary.totalInsertions).toBeGreaterThanOrEqual(3);
    expect(summary.totalDeletions).toBeGreaterThanOrEqual(1);
  });
});

describe('#2 Context compact & handoff utilities', () => {
  it('uses native /compact when available and structured prompt otherwise', () => {
    expect(buildCompactCommand([{ name: 'compact' }])).toBe('/compact');
    expect(buildCompactCommand([{ name: '/compact' }])).toBe('/compact');
    expect(buildCompactCommand([{ name: 'help' }])).toBe(DEFAULT_COMPACT_PROMPT);
    expect(buildCompactCommand()).toBe(DEFAULT_COMPACT_PROMPT);
  });

  it('builds concise handoff prompt from recent text messages', () => {
    const msgs = [
      { id: '1', type: 'text', position: 'right', content: { content: 'Tolong rapikan sidebar' } },
      { id: '2', type: 'text', position: 'left', content: { content: 'Sidebar sudah dirapikan jadi 2 baris.' } },
    ] as unknown as TMessage[];

    const prompt = buildHandoffPrompt(msgs, { workspace: '/home/ubuntu/proyek/sorbit', agentName: 'Antigravity' });
    expect(prompt).toContain('/home/ubuntu/proyek/sorbit');
    expect(prompt).toContain('**Bos:** Tolong rapikan sidebar');
    expect(prompt).toContain('**Antigravity:** Sidebar sudah dirapikan jadi 2 baris.');
  });
});

describe('#3 Plan Mode directive & clean bubble extraction', () => {
  it('wraps regular messages in Plan Mode and skips slash commands', () => {
    const wrapped = applyPlanModeDirective('Audit sistem auth Sorbit', true);
    expect(wrapped).toContain('[MODE RENCANA — BACA SAJA:');
    expect(wrapped).toContain('Audit sistem auth Sorbit');

    expect(applyPlanModeDirective('/compact', true)).toBe('/compact');
    expect(applyPlanModeDirective('Halo', false)).toBe('Halo');

    const extracted = extractPlanModeMessage(wrapped);
    expect(extracted.isPlanMode).toBe(true);
    expect(extracted.cleanText).toBe('Audit sistem auth Sorbit');

    const normal = extractPlanModeMessage('Halo biasa');
    expect(normal.isPlanMode).toBe(false);
    expect(normal.cleanText).toBe('Halo biasa');
  });
});

describe('#4 Interactive Decision Card extraction', () => {
  it('parses explicit ```sorbit-pilihan``` JSON blocks and strips them from markdown', () => {
    const raw = `Saya siapkan 2 opsi untuk Bos:\n\n\`\`\`sorbit-pilihan\n{"question":"Mau pakai tema apa?","options":[{"title":"Deep Nebula","description":"Ungu kaca elegan","recommended":true},{"title":"AMOLED Aurora","description":"Hitam pekat hemat baterai"}]}\n\`\`\``;
    const card = extractDecisionCard(raw);
    expect(card).not.toBeNull();
    expect(card?.question).toBe('Mau pakai tema apa?');
    expect(card?.options).toHaveLength(2);
    expect(card?.options[0].recommended).toBe(true);
    expect(card?.options[0].title).toBe('Deep Nebula');
    expect(stripDecisionBlock(raw)).toBe('Saya siapkan 2 opsi untuk Bos:');
  });

  it('auto-upgrades numbered AI recommendations into a Decision Card with Recommended badge', () => {
    const raw = [
      'Berikut 3 opsi perbaikan:',
      '1. **Kartu Diff + Undo 1-Ketuk** — paling aman buat edit kode dari HP (Direkomendasikan)',
      '2. **Menu Ringkas Konteks** — klik lingkaran konteks untuk /compact',
      '3. **Sakelar Mode Rencana** — kunci baca saja sebelum eksekusi',
      '',
      'Mau mulai dari nomor berapa dulu, Bos?',
    ].join('\n');

    const card = extractDecisionCard(raw);
    expect(card).not.toBeNull();
    expect(card?.options).toHaveLength(3);
    expect(card?.options[0].title).toBe('Kartu Diff + Undo 1-Ketuk');
    expect(card?.options[0].recommended).toBe(true);
    expect(card?.options[1].recommended).toBe(false);
    expect(card?.allowAll).toBe(true);
    expect(card?.question).toBe('Mau mulai dari nomor berapa dulu, Bos?');
  });
});

import { convertLatexDelimiters } from '@/renderer/utils/chat/latexDelimiters';
import { describe, expect, it } from 'vitest';

describe('convertLatexDelimiters', () => {
  it('converts block display math \\[...\\] to $$...$$', () => {
    const input = 'Here is block math: \\[E = mc^2\\]';
    const output = convertLatexDelimiters(input);
    expect(output).toBe('Here is block math: $$E = mc^2$$');
  });

  it('converts inline math \\(...\\) to $...$', () => {
    const input = 'Here is inline math: \\(x + y = z\\)';
    const output = convertLatexDelimiters(input);
    expect(output).toBe('Here is inline math: $x + y = z$');
  });

  it('preserves code blocks unchanged', () => {
    const input = '```\n\\[E = mc^2\\]\n```\nOutside: \\[a + b\\]';
    const output = convertLatexDelimiters(input);
    expect(output).toBe('```\n\\[E = mc^2\\]\n```\nOutside: $$a + b$$');
  });

  it('preserves inline code unchanged', () => {
    const input = 'Use `\\[E = mc^2\\]` in LaTeX, but \\(a = b\\) in math.';
    const output = convertLatexDelimiters(input);
    expect(output).toBe('Use `\\[E = mc^2\\]` in LaTeX, but $a = b$ in math.');
  });

  it('handles empty or non-string inputs safely', () => {
    expect(convertLatexDelimiters('')).toBe('');
    expect(convertLatexDelimiters(null as unknown as string)).toBe('');
  });

  it('escapes currency dollar amounts so prose between two prices is not parsed as math', () => {
    const input = 'fee 10% atau min $5, jadi bersih di tangan Bos sekitar **$10 USD / ±Rp160.000**';
    const output = convertLatexDelimiters(input);
    expect(output).toBe('fee 10% atau min \\$5, jadi bersih di tangan Bos sekitar **\\$10 USD / ±Rp160.000**');
  });

  it('escapes price ranges like $10-$30 while keeping real inline math intact', () => {
    expect(convertLatexDelimiters('Budget $10–$30 USD (rata-rata $15 USD)')).toBe(
      'Budget \\$10–\\$30 USD (rata-rata \\$15 USD)'
    );
    expect(convertLatexDelimiters('Rumus: $2x + 3 = 7$ dan $1 + 2 = 3$')).toBe(
      'Rumus: $2x + 3 = 7$ dan $1 + 2 = 3$'
    );
    expect(convertLatexDelimiters('Block: $$1 + 2 = 3$$')).toBe('Block: $$1 + 2 = 3$$');
  });
});

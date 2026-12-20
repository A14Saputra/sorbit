/**
 * Convert LaTeX-style math delimiters to dollar-sign delimiters
 * that remark-math can process, while protecting currency amounts
 * (e.g. `$5 ... $10 USD`) from being misparsed as inline LaTeX math.
 *
 * \[...\] → $$...$$ (block display math)
 * \(...\) → $...$  (inline math)
 *
 * Content inside fenced code blocks (``` or ~~~) and inline code spans (`)
 * is preserved unchanged.
 */
export function convertLatexDelimiters(text: string): string {
  if (!text || typeof text !== 'string') return text || '';
  const segments: string[] = [];
  let pos = 0;

  // Match fenced code blocks (``` or ~~~) and inline code spans
  const codeRegex = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;

  let match;
  while ((match = codeRegex.exec(text)) !== null) {
    // Process text before this code segment
    if (match.index > pos) {
      segments.push(replaceDelimiters(text.slice(pos, match.index)));
    }
    // Keep code segment unchanged
    segments.push(match[0]);
    pos = match.index + match[0].length;
  }

  // Process remaining text after last code segment
  if (pos < text.length) {
    segments.push(replaceDelimiters(text.slice(pos)));
  }

  return segments.join('');
}

/**
 * Escape single `$` signs that represent currency values (e.g. `$5`, `$10 USD`,
 * `$15.50`, `$1,000`) so `remark-math` does not swallow prose between two dollar
 * amounts as an inline LaTeX expression. Preserves `$$...$$` block math and real
 * math expressions such as `$x + y = z$` or `$2x + 3 = 7$`.
 */
function escapeCurrencyDollars(text: string): string {
  // Process line-by-line (keeping block `$$...$$` intact)
  return text
    .split(/(\$\$[\s\S]*?\$\$)/g)
    .map((chunk, idx) => {
      // Odd indices are `$$...$$` display math blocks — leave untouched
      if (idx % 2 === 1) return chunk;
      // Match an unescaped single `$` immediately followed by a digit.
      // It is treated as currency unless it opens a genuine inline math span
      // (`$2x + 3 = 7$`, `$1 + 1 = 2$`) with no prose words or markdown markers.
      return chunk.replace(/(^|[^\\$])\$(\d[\d.,]*)/g, (full, prefix: string, num: string, offset: number, src: string) => {
        const afterStart = offset + prefix.length + 1; // right after `$`
        const restOfLine = src.slice(afterStart).split('\n')[0] ?? '';
        // Find the next unescaped single `$` on the same line
        const closeMatch = restOfLine.match(/(?:^|[^\\])\$(?!\$)/);
        if (!closeMatch || closeMatch.index === undefined) {
          // Only one `$` on this line, still safe to escape currency in case another
          // `$` appears on a following line within the same paragraph.
          return `${prefix}\\$${num}`;
        }
        const closePos = closeMatch.index + (closeMatch[0].length - 1);
        const inside = restOfLine.slice(0, closePos);
        const charAfterClose = restOfLine[closePos + 1] ?? '';
        const charBeforeClose = closePos > 0 ? restOfLine[closePos - 1] : '';

        // If the closing `$` is immediately followed by a digit (e.g. `$5 ... $10`),
        // preceded by whitespace or markdown punctuation (`**`, `(`, `-`, `–`, `/`),
        // or the span contains normal multi-letter prose words (without leading `\`),
        // then this is currency prose, NOT math.
        const looksLikeCurrency =
          /\d/.test(charAfterClose) ||
          /[\s*([\-–—/,:;]/.test(charBeforeClose) ||
          /(?:^|[^\\a-zA-Z])[a-zA-Z]{3,}/.test(inside) ||
          /[*`]/.test(inside) ||
          inside.trim() === num;

        if (looksLikeCurrency) {
          return `${prefix}\\$${num}`;
        }
        return full;
      });
    })
    .join('');
}

function replaceDelimiters(text: string): string {
  // Replace \[...\] with $$...$$ (block display math, supports multiline)
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_match, content: string) => `$$${content}$$`);
  // Replace \(...\) with $...$ (inline math)
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_match, content: string) => `$${content}$`);
  // Protect currency `$5`, `$10 USD`, etc. from being misparsed as inline math
  text = escapeCurrencyDollars(text);
  return text;
}

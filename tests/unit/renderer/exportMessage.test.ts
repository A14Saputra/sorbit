import { describe, expect, it } from 'vitest';
import { buildExportFilename, buildPrintableHtmlDocument } from '@/renderer/utils/chat/exportMessage';

describe('exportMessage helpers', () => {
  it('builds a clean slugified filename from the first heading', () => {
    const name = buildExportFilename('### Proposal Jasa Word & PPT!\nIsi detail...', 'md');
    expect(name).toMatch(/^sorbit-proposal-jasa-word-ppt-\d{4}-\d{2}-\d{2}\.md$/);
  });

  it('escapes HTML safely and renders headings, bullets, and code blocks', () => {
    const html = buildPrintableHtmlDocument('# Judul <script>alert(1)</script>\n- Item **satu**\n```js\nconst a = 1;\n```');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('<li>Item <strong>satu</strong></li>');
    expect(html).toContain('<pre><code>const a = 1;</code></pre>');
  });
});

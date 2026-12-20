/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { copyText } from '@/renderer/utils/ui/clipboard';

export function buildExportFilename(rawText: string, ext: 'md' | 'html'): string {
  const firstLine =
    rawText
      .split(/\r?\n/)
      .map((l) => l.replace(/^[#>*\-\s`]+/, '').trim())
      .find((l) => l.length > 0) || 'jawaban-sorbit';

  const slug = firstLine
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);

  const datePart = new Date().toISOString().slice(0, 10);
  return `sorbit-${slug || 'catatan'}-${datePart}.${ext}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inlineFormatHtml(text: string): string {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

/**
 * Render clean printable HTML (ready for "Save as PDF" on Chrome Android/Desktop).
 */
export function buildPrintableHtmlDocument(rawText: string, title = 'Dokumen Sorbit'): string {
  const lines = rawText.split(/\r?\n/);
  const parts: string[] = [];
  let inCode = false;
  let codeLines: string[] = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      parts.push('</ul>');
      inList = false;
    }
  };

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      closeList();
      if (inCode) {
        parts.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      closeList();
      const level = heading[1].length;
      parts.push(`<h${level}>${inlineFormatHtml(heading[2])}</h${level}>`);
      continue;
    }

    const bullet = line.match(/^\s*[-*•]\s+(.+)$/);
    if (bullet) {
      if (!inList) {
        parts.push('<ul>');
        inList = true;
      }
      parts.push(`<li>${inlineFormatHtml(bullet[1])}</li>`);
      continue;
    }

    closeList();
    if (!line.trim()) {
      parts.push('<div class="spacer"></div>');
    } else {
      parts.push(`<p>${inlineFormatHtml(line)}</p>`);
    }
  }
  closeList();
  if (inCode && codeLines.length > 0) {
    parts.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  }

  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; max-width: 780px; margin: 28px auto; padding: 0 18px; color: #111827; line-height: 1.65; }
  h1, h2, h3, h4 { color: #0f172a; margin-top: 1.3em; margin-bottom: 0.45em; }
  p { margin: 0.4em 0; }
  ul { padding-left: 1.4em; margin: 0.4em 0; }
  code { background: #f1f5f9; padding: 2px 5px; border-radius: 4px; font-size: 0.92em; }
  pre { background: #0f172a; color: #e2e8f0; padding: 12px 14px; border-radius: 8px; overflow-x: auto; }
  pre code { background: transparent; color: inherit; padding: 0; }
  .spacer { height: 8px; }
  .toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 18px; padding-bottom: 10px; border-bottom: 1px solid #e5e7eb; font-size: 13px; color: #475569; }
  .btn { background: #4f46e5; color: #fff; border: 0; padding: 7px 14px; border-radius: 8px; font-weight: 600; cursor: pointer; }
  @media print { .toolbar { display: none; } body { margin: 0; max-width: none; } }
</style>
</head>
<body>
  <div class="toolbar">
    <span>Diekspor dari Sorbit</span>
    <button class="btn" onclick="window.print()">Cetak / Simpan PDF</button>
  </div>
  ${parts.join('\n  ')}
</body>
</html>`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadMarkdownFile(rawText: string): string {
  const filename = buildExportFilename(rawText, 'md');
  const blob = new Blob([rawText], { type: 'text/markdown;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return filename;
}

export function downloadPrintableHtmlFile(rawText: string): string {
  const filename = buildExportFilename(rawText, 'html');
  const html = buildPrintableHtmlDocument(rawText, filename.replace(/\.html$/, ''));
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return filename;
}

export async function shareMessageContent(rawText: string): Promise<'shared' | 'copied' | 'cancelled'> {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  if (nav && typeof nav.share === 'function') {
    try {
      await nav.share({ title: 'Sorbit', text: rawText });
      return 'shared';
    } catch (err) {
      if ((err as { name?: string } | null)?.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }
  await copyText(rawText);
  return 'copied';
}

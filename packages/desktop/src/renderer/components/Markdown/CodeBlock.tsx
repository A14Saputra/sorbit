/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Message } from '@arco-design/web-react';
import { Copy, Down, Up } from '@icon-park/react';
import katex from 'katex';
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import SyntaxHighlighter from 'react-syntax-highlighter';
import { vs, vs2015 } from 'react-syntax-highlighter/dist/esm/styles/hljs';
import { copyText } from '@/renderer/utils/ui/clipboard';
import MermaidBlock from './MermaidBlock';
import WavedromBlock from './WavedromBlock';
import BrankasFormBlock from './BrankasFormBlock';
import { formatCode, getDiffLineStyle } from './markdownUtils';

const PREVIEW_LINES = 3;
// code span: font-size 13px, line-height 20px (per ShadowView injection)
const CODE_LINE_HEIGHT = 20;
// SyntaxHighlighter pre padding: 0.5em top + 0.5em bottom ≈ 13px each side
const CODE_PADDING_VERTICAL = 20;
const COLLAPSED_HEIGHT = PREVIEW_LINES * CODE_LINE_HEIGHT + CODE_PADDING_VERTICAL;

type CodeBlockProps = {
  children: string;
  className?: string;
  node?: unknown;
  hiddenCodeCopyButton?: boolean;
  codeStyle?: React.CSSProperties;
  // Enable drag-to-pan + zoom on rendered diagrams (Mermaid, WaveDrom). Chat
  // messages and the preview panel both opt in; other surfaces keep diagrams
  // static.
  diagramPanZoom?: boolean;
  [key: string]: unknown;
};

function CodeBlock(props: CodeBlockProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const [currentTheme, setCurrentTheme] = useState<'light' | 'dark'>(
    () => (document.documentElement.getAttribute('data-theme') as 'light' | 'dark') || 'light'
  );

  React.useEffect(() => {
    const update = () => {
      setCurrentTheme((document.documentElement.getAttribute('data-theme') as 'light' | 'dark') || 'light');
    };
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  const toggleExpanded = () => {
    const willCollapse = expanded;
    setExpanded((v) => !v);
    if (willCollapse && containerRef.current) {
      requestAnimationFrame(() => {
        containerRef.current?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      });
    }
  };

  const {
    children,
    className,
    node: _node,
    hiddenCodeCopyButton: _h,
    codeStyle: _c,
    diagramPanZoom: _dpz,
    ...rest
  } = props;
  const match = /language-(\w+)/.exec(className || '');
  const language = match?.[1] || 'text';

  // KaTeX math blocks
  if (language === 'latex' || language === 'math' || language === 'tex') {
    const latexSource = String(children).replace(/\n$/, '');
    const isFullDocument = /\\(documentclass|begin\{document\}|usepackage)\b/.test(latexSource);
    if (!isFullDocument) {
      try {
        const html = katex.renderToString(latexSource, { displayMode: true, throwOnError: false });
        return <div className='katex-display' dangerouslySetInnerHTML={{ __html: html }} />;
      } catch {
        // fall through
      }
    }
  }

  if (language === 'mermaid') {
    return <MermaidBlock code={formatCode(children)} style={props.codeStyle} enablePanZoom={props.diagramPanZoom} />;
  }

  // Kartu form aman Brankas: blok berpagar `brankas-form` berisi jalur form.
  if (language === 'brankas-form' || language === 'brankasform') {
    return <BrankasFormBlock alamat={formatCode(children)} />;
  }

  if (language === 'wavedrom' || language === 'wavejson') {
    return <WavedromBlock code={formatCode(children)} style={props.codeStyle} enablePanZoom={props.diagramPanZoom} />;
  }

  // Inline code (single line)
  if (!String(children).includes('\n')) {
    return (
      <code {...rest} className={className} style={{ fontWeight: 'bold' }}>
        {children}
      </code>
    );
  }

  const isDiff = language === 'diff';
  const formattedContent = formatCode(children);
  const totalLines = formattedContent.split('\n').length;
  const canCollapse = totalLines > PREVIEW_LINES;
  const codeTheme = currentTheme === 'dark' ? vs2015 : vs;
  const diffLines = isDiff ? formattedContent.split('\n') : [];
  const isDark = currentTheme === 'dark';

  const handleCopy = () => {
    void copyText(formattedContent)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
        try {
          Message.success(t('common.copySuccess'));
        } catch {
          /* Shadow DOM portal may fail silently */
        }
      })
      .catch(() => {
        try {
          Message.error(t('common.copyFailed'));
        } catch {
          /* ignore */
        }
      });
  };

  const iconFill = isDark ? 'rgba(255,255,255,0.68)' : 'rgba(0,0,0,0.55)';
  const footerTextColor = isDark ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.45)';
  const borderColor = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.09)';
  const bgColor = isDark ? 'rgba(15,18,26,0.82)' : 'var(--bg-2)';
  const headerBg = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.035)';

  return (
    <div
      ref={containerRef}
      // Code is inherently left-to-right; keep it that way under an RTL document.
      dir='ltr'
      style={{ width: '100%', minWidth: 0, maxWidth: '100%', ...props.codeStyle }}
      className='group'
    >
      <div
        style={{
          backgroundColor: bgColor,
          border: `1px solid ${borderColor}`,
          borderRadius: '10px',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '6px 12px',
            backgroundColor: headerBg,
            borderBottom: `1px solid ${borderColor}`,
          }}
        >
          <span
            style={{
              color: footerTextColor,
              fontSize: '12px',
              lineHeight: '16px',
              fontFamily: 'var(--font-mono)',
            }}
          >
            {language.toLocaleLowerCase()}
          </span>
          <div
            className='opacity-85 hover:opacity-100 transition-opacity'
            style={{ display: 'flex', alignItems: 'center', gap: '10px' }}
          >
            {canCollapse && (
              <span title={expanded ? t('common.collapse') : t('common.expand')} style={{ display: 'flex' }}>
                {expanded ? (
                  <Up
                    theme='outline'
                    size='14'
                    style={{ cursor: 'pointer', display: 'block' }}
                    fill={iconFill}
                    onClick={toggleExpanded}
                  />
                ) : (
                  <Down
                    theme='outline'
                    size='14'
                    style={{ cursor: 'pointer', display: 'block' }}
                    fill={iconFill}
                    onClick={toggleExpanded}
                  />
                )}
              </span>
            )}
            <button
              type='button'
              title={t('common.copy')}
              onClick={handleCopy}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '4px 8px',
                minHeight: '28px',
                border: 'none',
                borderRadius: '6px',
                background: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
                color: iconFill,
                fontSize: '12px',
                lineHeight: '16px',
                cursor: 'pointer',
              }}
            >
              <Copy theme='outline' size='13' style={{ display: 'block' }} fill={iconFill} />
              <span>{copied ? t('common.copySuccess') : t('common.copy')}</span>
            </button>
          </div>
        </div>

        {/* Code content — always full content, clipped by maxHeight when collapsed */}
        <div
          style={{
            maxHeight: canCollapse && !expanded ? `${COLLAPSED_HEIGHT}px` : 'none',
            overflowY: 'hidden',
            overflowX: 'auto',
            WebkitOverflowScrolling: 'touch',
            maxWidth: '100%',
            boxSizing: 'border-box',
          }}
        >
          <SyntaxHighlighter
            children={formattedContent}
            language={language}
            style={codeTheme}
            PreTag='div'
            wrapLines={isDiff}
            lineProps={
              isDiff
                ? (lineNumber: number) => ({
                    style: {
                      display: 'block',
                      ...getDiffLineStyle(diffLines[lineNumber - 1] || '', isDark),
                    },
                  })
                : undefined
            }
            customStyle={{
              margin: 0,
              padding: '10px 12px',
              borderRadius: 0,
              border: 'none',
              background: 'transparent',
              color: 'var(--text-primary)',
              overflowX: 'auto',
              maxWidth: '100%',
            }}
            codeTagProps={{
              style: {
                color: 'var(--text-primary)',
                background: 'transparent',
              },
            }}
          />
        </div>

        {/* Footer */}
        {canCollapse && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              padding: '6px 12px',
              cursor: 'pointer',
              gap: '4px',
              borderTop: `1px solid ${borderColor}`,
            }}
            onClick={toggleExpanded}
          >
            <span style={{ color: footerTextColor, fontSize: '12px' }}>
              {expanded ? t('common.collapse') : t('common.viewMoreLines', { count: totalLines - PREVIEW_LINES })}
            </span>
            {expanded ? (
              <Up theme='outline' size='12' fill={footerTextColor} />
            ) : (
              <Down theme='outline' size='12' fill={footerTextColor} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default CodeBlock;

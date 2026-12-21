import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const RENDERER_ROOT = path.resolve(__dirname, '../../../../packages/desktop/src/renderer');

function readRenderer(relPath: string): string {
  return readFileSync(path.join(RENDERER_ROOT, relPath), 'utf8');
}

describe('Refined Cosmic Glass design system guarantees', () => {
  it('removes spinning conic-gradient sendbox border and infinite bubble/button shifts', () => {
    const auroraCss = readRenderer('styles/themes/aurora.css');
    expect(auroraCss).not.toContain('conic-gradient');
    expect(auroraCss).not.toContain('au-spin');
    expect(auroraCss).not.toContain('au-shift');
  });

  it('removes hardcoded purple-pink SVG ribbon and fake stars from cosmic.css', () => {
    const cosmicCss = readRenderer('styles/themes/cosmic.css');
    expect(cosmicCss).not.toContain('data:image/svg+xml');
    expect(cosmicCss).not.toContain('cosmic-twinkle');
    expect(cosmicCss).not.toContain('cosmic-float');
  });

  it('defines dynamic --sorbit-accent-rgb tokens across all 3 Galaxy presets', () => {
    const galaxyCss = readRenderer('styles/themes/galaxy.css');
    expect(galaxyCss).toMatch(/\[data-aurora='nebula'\][\s\S]*?--sorbit-accent-rgb:/);
    expect(galaxyCss).toMatch(/\[data-aurora='amoled'\][\s\S]*?--sorbit-accent-rgb:/);
    expect(galaxyCss).toMatch(/\[data-aurora='milkyway'\][\s\S]*?--sorbit-accent-rgb:/);
  });

  it('uses seamless sidebar section labels and mobile ghost action buttons without opaque boxes', () => {
    const layoutCss = readRenderer('styles/layout.css');
    expect(layoutCss).not.toContain('background-color: var(--bg-5)');
    expect(layoutCss).toContain('background-color: transparent !important;');
    expect(layoutCss).toContain("color-mix(in srgb, var(--bg-base) 94%, transparent)");
  });

  it('keeps zero hardcoded rgba(99, 102, 241) indigo leaks in core themed UI files', () => {
    const files = [
      'components/layout/Sider/index.tsx',
      'components/layout/Sider/SiderFooter.tsx',
      'pages/settings/components/settings.css',
      'components/settings/SettingsModal/contents/AppearanceModalContent/AuroraPaletteSelect.tsx',
      'components/Markdown/LocalFileLink.tsx',
      'components/layout/PrivacyLockOverlay.tsx',
      'pages/tugas/index.tsx',
      'pages/berkas/index.tsx',
      'pages/otomatisasi/index.tsx',
      'pages/login/LoginPage.css',
      'pages/conversation/Messages/MessageList.tsx',
      'pages/conversation/Messages/components/MessageText.tsx',
      'pages/conversation/Messages/components/MessagePermission/PermissionRequestPanel.module.css',
    ];
    for (const file of files) {
      expect(readRenderer(file), `${file} should use dynamic accent tokens`).not.toMatch(/rgba\(\s*99\s*,\s*102\s*,\s*241/);
    }
  });

  it('removes hazy hero text-shadow and keeps crisp inline code styling', () => {
    const glowGuidCss = readRenderer('styles/themes/glow-guid.css');
    const codeBlockTsx = readRenderer('components/Markdown/CodeBlock.tsx');
    expect(glowGuidCss).toContain('text-shadow: none;');
    expect(codeBlockTsx).not.toContain("fontWeight: 'bold'");
  });
});

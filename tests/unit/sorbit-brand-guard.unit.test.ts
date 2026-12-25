import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  normalizeSorbitBrandLogo,
  normalizeSorbitBrandName,
  normalizeSorbitSkillLabel,
  SORBIT_BRAND_LOGO_URL,
  SORBIT_CLI_DISPLAY_NAME,
} from '@/common/backendContract';

const REPO_ROOT = path.resolve(__dirname, '../..');

function walkFiles(dir: string, exts: Set<string>, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'out', '.git', 'bundled-aioncore'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

describe('Sorbit Brand Guard (anti-regresi rebranding total)', () => {
  it('menormalkan nama agen, logo lama, dan label skill bawaan menjadi Sorbit', () => {
    expect(normalizeSorbitBrandName('Aion CLI')).toBe(SORBIT_CLI_DISPLAY_NAME);
    expect(normalizeSorbitBrandName('  aion cli  ')).toBe(SORBIT_CLI_DISPLAY_NAME);
    expect(normalizeSorbitBrandName('Configure AionUi with AionCore')).toBe('Configure Sorbit with Sorbit Core');
    expect(normalizeSorbitBrandName('AionHub')).toBe('Sorbit Hub');

    expect(normalizeSorbitBrandLogo('/api/assets/logos/brand/aion.svg')).toBe(SORBIT_BRAND_LOGO_URL);
    expect(normalizeSorbitBrandLogo('/api/assets/logos/brand/aion.svg?v=1')).toBe(SORBIT_BRAND_LOGO_URL);
    expect(normalizeSorbitBrandLogo('/api/assets/logos/brand/claude.svg')).toBe('/api/assets/logos/brand/claude.svg');

    expect(normalizeSorbitSkillLabel('aionui-config')).toBe('sorbit-config');
    expect(normalizeSorbitSkillLabel('aionui-troubleshooting')).toBe('sorbit-troubleshooting');
    expect(normalizeSorbitSkillLabel('aionui-webui-public')).toBe('sorbit-webui-public');
    expect(normalizeSorbitSkillLabel('aionui-webui-setup')).toBe('sorbit-webui-setup');
    expect(normalizeSorbitSkillLabel('frontend-design')).toBe('frontend-design');
  });

  it('memastikan 0 teks merek AionUi/AionCore/Aion CLI/AionHub di nilai locale id-ID & en-US', () => {
    const localesRoot = path.join(REPO_ROOT, 'packages/desktop/src/renderer/services/i18n/locales');
    const forbidden = /\b(AionUi|AionCore|Aion CLI|AionHub)\b|aionui\.com|iOfficeAI\/Aion/i;
    const leaks: string[] = [];

    const checkValue = (val: unknown, locPath: string) => {
      if (typeof val === 'string') {
        if (forbidden.test(val)) leaks.push(`${locPath}: ${val}`);
      } else if (Array.isArray(val)) {
        val.forEach((item, idx) => checkValue(item, `${locPath}[${idx}]`));
      } else if (val && typeof val === 'object') {
        for (const [k, v] of Object.entries(val)) {
          checkValue(v, `${locPath}.${k}`);
        }
      }
    };

    for (const loc of ['id-ID', 'en-US']) {
      const dir = path.join(localesRoot, loc);
      for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
        const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        checkValue(parsed, `${loc}/${file}`);
      }
    }

    expect(leaks).toEqual([]);
  });

  it('memastikan 0 URL produksi aionui.com atau iOfficeAI/AionUi di packages/desktop/src', () => {
    const srcRoot = path.join(REPO_ROOT, 'packages/desktop/src');
    const files = walkFiles(srcRoot, new Set(['.ts', '.tsx', '.html', '.css']));
    const urlPattern = /https?:\/\/[^\s'"]*(?:aionui\.com|iOfficeAI\/Aion)/i;
    const leaks: string[] = [];

    for (const file of files) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line.includes('Copyright') && line.includes('AionUi')) return;
        if (urlPattern.test(line)) {
          leaks.push(`${path.relative(REPO_ROOT, file)}:${idx + 1}: ${line.trim()}`);
        }
      });
    }

    expect(leaks).toEqual([]);
  });

  it('memastikan log startup web-cli dan scripts/webui tidak lagi mencetak AionUi WebUI', () => {
    const webCli = fs.readFileSync(path.join(REPO_ROOT, 'packages/web-cli/src/index.ts'), 'utf8');
    const webuiScript = fs.readFileSync(path.join(REPO_ROOT, 'scripts/webui.ts'), 'utf8');
    const manifest = fs.readFileSync(path.join(REPO_ROOT, 'public/manifest.webmanifest'), 'utf8');

    expect(webCli).not.toContain('AionUi WebUI');
    expect(webCli).not.toMatch(/aioncore/i);
    expect(webCli).toContain('sorbitCoreStandalone');
    expect(webCli).toContain('Sorbit WebUI is ready');
    expect(webuiScript).not.toContain('AionUi WebUI');
    expect(webuiScript).not.toMatch(/aioncore/i);
    expect(webuiScript).toContain('sorbitCoreStandalone');
    expect(webuiScript).toContain('Sorbit WebUI is ready');
    expect(manifest).not.toMatch(/aionui/i);
    expect(fs.existsSync(path.join(REPO_ROOT, 'resources/bundled-aioncore'))).toBe(false);
    expect(fs.existsSync(path.join(REPO_ROOT, 'scripts/prepareAioncore.js'))).toBe(false);
    expect(fs.existsSync(path.join(REPO_ROOT, 'scripts/resolveAioncoreVersion.js'))).toBe(false);
  });
});

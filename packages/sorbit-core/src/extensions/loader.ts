/**
 * Loader Ekstensi Sorbit (`@sorbit/core` Fase 2).
 *
 * Memindai direktori ekstensi (`SORBIT_EXTENSIONS_PATH` atau `<dataDir>/extensions`),
 * membaca **`sorbit-extension.json`** sebagai prioritas utama dengan fallback
 * `aion-extension.json` selama masa transisi.
 * Menyimpan status aktif/nonaktif di `<dataDir>/extension-states.json`.
 */

import fs from 'node:fs';
import path from 'node:path';

export type ExtensionSettingsTabManifest = {
  id: string;
  name: string;
  entryPoint: string;
  icon?: string;
  position?: { anchor?: string; relativeTo?: string; placement?: string };
  order?: number;
};

export type ExtensionManifest = {
  name: string;
  displayName?: string;
  version?: string;
  description?: string;
  author?: string;
  icon?: string;
  contributes?: {
    settingsTabs?: ExtensionSettingsTabManifest[];
    themes?: Array<Record<string, unknown>>;
    assistants?: Array<Record<string, unknown>>;
    agents?: Array<Record<string, unknown>>;
    acpAdapters?: Array<Record<string, unknown>>;
    mcpServers?: Array<Record<string, unknown>>;
    skills?: Array<{ name: string; description?: string; location?: string }>;
    webui?: Array<Record<string, unknown>>;
  };
};

export type LoadedExtension = {
  name: string;
  displayName: string;
  version: string;
  description: string;
  enabled: boolean;
  source: 'env' | 'user';
  dir: string;
  manifestFile: 'sorbit-extension.json' | 'aion-extension.json';
  manifest: ExtensionManifest;
};

type ExtensionStateFile = Record<string, { enabled: boolean; reason?: string; updatedAt: number }>;

export function resolveExtensionsDir(dataDir: string, explicitDir?: string): { dir: string; source: 'env' | 'user' } {
  if (explicitDir) return { dir: path.resolve(explicitDir), source: 'env' };
  const envPath = process.env.SORBIT_EXTENSIONS_PATH || process.env.AIONUI_EXTENSIONS_PATH;
  if (envPath && envPath.trim()) {
    return { dir: path.resolve(envPath.trim()), source: 'env' };
  }
  return { dir: path.join(dataDir, 'extensions'), source: 'user' };
}

function stateFilePath(dataDir: string): string {
  return path.join(dataDir, 'extension-states.json');
}

export function loadExtensionStates(dataDir: string): ExtensionStateFile {
  try {
    const file = stateFilePath(dataDir);
    if (!fs.existsSync(file)) return {};
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as ExtensionStateFile) : {};
  } catch {
    return {};
  }
}

export function saveExtensionState(dataDir: string, name: string, enabled: boolean, reason?: string): void {
  const states = loadExtensionStates(dataDir);
  states[name] = { enabled, ...(reason ? { reason } : {}), updatedAt: Date.now() };
  fs.mkdirSync(dataDir, { recursive: true });
  const file = stateFilePath(dataDir);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(states, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

export function scanExtensions(dataDir: string, explicitDir?: string): LoadedExtension[] {
  const { dir, source } = resolveExtensionsDir(dataDir, explicitDir);
  if (!fs.existsSync(dir)) return [];

  const states = loadExtensionStates(dataDir);
  const results: LoadedExtension[] = [];

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const extDir = path.join(dir, entry.name);
    const sorbitManifest = path.join(extDir, 'sorbit-extension.json');
    const legacyManifest = path.join(extDir, 'aion-extension.json');

    let manifestPath: string | null = null;
    let manifestFile: 'sorbit-extension.json' | 'aion-extension.json' = 'sorbit-extension.json';

    if (fs.existsSync(sorbitManifest)) {
      manifestPath = sorbitManifest;
      manifestFile = 'sorbit-extension.json';
    } else if (fs.existsSync(legacyManifest)) {
      manifestPath = legacyManifest;
      manifestFile = 'aion-extension.json';
    }
    if (!manifestPath) continue;

    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ExtensionManifest;
      const name = (manifest.name || entry.name).trim();
      const enabled = states[name]?.enabled ?? true;
      results.push({
        name,
        displayName: (manifest.displayName || name).trim(),
        version: manifest.version || '1.0.0',
        description: manifest.description || '',
        enabled,
        source,
        dir: extDir,
        manifestFile,
        manifest,
      });
    } catch {
      // lewati manifest rusak agar tidak menjatuhkan ekstensi lain
    }
  }

  return results.toSorted((a, b) => a.name.localeCompare(b.name));
}

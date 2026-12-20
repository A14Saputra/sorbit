/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PermissionPanelOption } from '@/renderer/pages/conversation/Messages/components/MessagePermission/permissionOptions';

const AUTO_ALLOW_STORAGE_KEY = 'sorbit:permission:autoAllowSessions';
const RESOLVED_STORAGE_KEY = 'sorbit:permission:resolvedIds';
const MAX_RESOLVED_STORED = 400;

type Listener = () => void;

const autoAllowListeners = new Set<Listener>();
const resolvedListeners = new Set<Listener>();

function readStorageSet(key: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return new Set();
    return new Set(arr.filter((v): v is string => typeof v === 'string' && v.length > 0));
  } catch {
    return new Set();
  }
}

function writeStorageSet(key: string, values: Set<string>, limit?: number): void {
  if (typeof window === 'undefined') return;
  try {
    let arr = Array.from(values);
    if (limit && arr.length > limit) {
      arr = arr.slice(arr.length - limit);
    }
    window.sessionStorage.setItem(key, JSON.stringify(arr));
  } catch {
    // Ignore storage quota / private-mode errors.
  }
}

let autoAllowSessions = readStorageSet(AUTO_ALLOW_STORAGE_KEY);
let resolvedPermissionIds = readStorageSet(RESOLVED_STORAGE_KEY);

function notify(set: Set<Listener>): void {
  for (const fn of set) {
    fn();
  }
}

export function isAutoAllowSession(conversationId?: string): boolean {
  if (!conversationId) return false;
  return autoAllowSessions.has(conversationId);
}

export function enableAutoAllowSession(conversationId?: string): void {
  if (!conversationId) return;
  if (autoAllowSessions.has(conversationId)) return;
  autoAllowSessions = new Set(autoAllowSessions);
  autoAllowSessions.add(conversationId);
  writeStorageSet(AUTO_ALLOW_STORAGE_KEY, autoAllowSessions);
  notify(autoAllowListeners);
}

export function disableAutoAllowSession(conversationId?: string): void {
  if (!conversationId) return;
  if (!autoAllowSessions.has(conversationId)) return;
  autoAllowSessions = new Set(autoAllowSessions);
  autoAllowSessions.delete(conversationId);
  writeStorageSet(AUTO_ALLOW_STORAGE_KEY, autoAllowSessions);
  notify(autoAllowListeners);
}

export function subscribeAutoAllowSession(listener: Listener): () => void {
  autoAllowListeners.add(listener);
  return () => {
    autoAllowListeners.delete(listener);
  };
}

export function isPermissionResolved(messageId?: string): boolean {
  if (!messageId) return false;
  return resolvedPermissionIds.has(messageId);
}

export function markPermissionResolved(messageId?: string): void {
  if (!messageId) return;
  if (resolvedPermissionIds.has(messageId)) return;
  resolvedPermissionIds = new Set(resolvedPermissionIds);
  resolvedPermissionIds.add(messageId);
  writeStorageSet(RESOLVED_STORAGE_KEY, resolvedPermissionIds, MAX_RESOLVED_STORED);
  notify(resolvedListeners);
}

export function subscribeResolvedPermissions(listener: Listener): () => void {
  resolvedListeners.add(listener);
  return () => {
    resolvedListeners.delete(listener);
  };
}

export function getResolvedPermissionsSnapshot(): ReadonlySet<string> {
  return resolvedPermissionIds;
}

/**
 * Reset in-memory & sessionStorage state (for tests).
 */
export function resetPermissionSessionStateForTests(): void {
  autoAllowSessions = new Set();
  resolvedPermissionIds = new Set();
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(AUTO_ALLOW_STORAGE_KEY);
      window.sessionStorage.removeItem(RESOLVED_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  notify(autoAllowListeners);
  notify(resolvedListeners);
}

/**
 * Pick the best non-disabled "allow" option to auto-submit when session auto-allow is active.
 */
export function pickAllowOption(options: PermissionPanelOption[]): PermissionPanelOption | null {
  const enabled = options.filter((opt) => !opt.disabled);
  const allowAlways = enabled.find((opt) => opt.intent === 'allow-always');
  if (allowAlways) return allowAlways;
  const allowOnce = enabled.find((opt) => opt.intent === 'allow-once');
  if (allowOnce) return allowOnce;
  const byLabel = enabled.find(
    (opt) =>
      opt.intent === 'neutral' &&
      /(allow|izinkan|setuju|approve|proceed|yes|ya)/i.test(`${opt.label} ${opt.value}`) &&
      !/(deny|reject|tolak|cancel|batal)/i.test(`${opt.label} ${opt.value}`)
  );
  return byLabel ?? null;
}

/**
 * Determine whether an option represents a Deny / Reject action that deserves
 * an explicit confirmation warning so users do not accidentally tap Deny on mobile.
 */
export function isRejectOption(option: PermissionPanelOption): boolean {
  if (option.intent === 'reject-once' || option.intent === 'reject-always') {
    return true;
  }
  return /\b(deny|reject|tolak)\b/i.test(`${option.label} ${option.value}`);
}

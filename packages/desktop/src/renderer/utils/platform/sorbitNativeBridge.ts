/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export interface SorbitNativeInterface {
  isNativeApk?: () => boolean;
  getAppVersion?: () => string;
  hasNotificationPermission?: () => boolean;
  requestNotificationPermission?: () => void;
  notify?: (title: string, body: string, route?: string) => boolean;
  isKeepAliveEnabled?: () => boolean;
  setKeepAliveEnabled?: (enabled: boolean) => boolean;
  setActiveTarget?: (targetType: string, targetId: string) => void;
  setAgentBusy?: (busy: boolean, statusText?: string) => void;
  isIgnoringBatteryOptimizations?: () => boolean;
  openBatterySettings?: () => void;
}

declare global {
  interface Window {
    SorbitNative?: SorbitNativeInterface;
  }
}

export const SORBIT_APP_RESUME_EVENT = 'sorbit-app-resume';

export function getSorbitNative(): SorbitNativeInterface | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.SorbitNative;
  if (!bridge || typeof bridge !== 'object') return null;
  return bridge;
}

export function isSorbitAndroidApk(): boolean {
  const bridge = getSorbitNative();
  if (bridge) {
    try {
      return typeof bridge.isNativeApk === 'function' ? Boolean(bridge.isNativeApk()) : true;
    } catch {
      return true;
    }
  }
  if (typeof navigator !== 'undefined' && /;\s*wv\)/i.test(navigator.userAgent || '')) {
    return true;
  }
  return false;
}

export function notifyNativeApk(title: string, body: string, route?: string): boolean {
  const bridge = getSorbitNative();
  if (!bridge || typeof bridge.notify !== 'function') return false;
  try {
    return Boolean(bridge.notify(title, body, route ?? ''));
  } catch {
    return false;
  }
}

export function setNativeActiveTarget(targetType: 'conversation' | 'team' | '', targetId: string): void {
  const bridge = getSorbitNative();
  if (!bridge || typeof bridge.setActiveTarget !== 'function') return;
  try {
    bridge.setActiveTarget(targetType, targetId);
  } catch {
    // Ignore native bridge error
  }
}

export function setNativeAgentBusy(busy: boolean, statusText?: string): void {
  const bridge = getSorbitNative();
  if (!bridge || typeof bridge.setAgentBusy !== 'function') return;
  try {
    bridge.setAgentBusy(busy, statusText ?? '');
  } catch {
    // Ignore native bridge error
  }
}

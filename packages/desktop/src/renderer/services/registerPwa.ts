/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Notification } from '@arco-design/web-react';
import { isElectronDesktop } from '@renderer/utils/platform';

const SERVICE_WORKER_URL = './sw.js';
const LOCALHOST_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const UPDATE_NOTICE_ID = 'sorbit-sw-update-notice';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let updateBannerShown = false;
let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let installListenersAttached = false;
const installSubscribers = new Set<() => void>();

function notifyInstallSubscribers(): void {
  for (const fn of installSubscribers) {
    fn();
  }
}

export function isAndroidApkWebView(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const win = window as unknown as { SorbitNative?: { isNativeApk?: () => boolean } };
    if (win.SorbitNative?.isNativeApk?.()) return true;
    return typeof navigator !== 'undefined' && /;\s*wv\)/i.test(navigator.userAgent || '');
  } catch {
    return false;
  }
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const byMedia =
      typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
    const byIOS = typeof navigator !== 'undefined' && (navigator as { standalone?: boolean }).standalone === true;
    return Boolean(byMedia || byIOS || isAndroidApkWebView());
  } catch {
    return false;
  }
}

export function canPromptPwaInstall(): boolean {
  return deferredInstallPrompt !== null && !isStandalonePwa();
}

export function subscribePwaInstall(listener: () => void): () => void {
  installSubscribers.add(listener);
  return () => {
    installSubscribers.delete(listener);
  };
}

export async function triggerPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredInstallPrompt) return 'unavailable';
  const promptEvent = deferredInstallPrompt;
  deferredInstallPrompt = null;
  notifyInstallSubscribers();
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    return choice.outcome;
  } catch {
    return 'dismissed';
  }
}

function attachInstallPromptListeners(): void {
  if (installListenersAttached || typeof window === 'undefined' || isElectronDesktop()) return;
  installListenersAttached = true;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event as BeforeInstallPromptEvent;
    notifyInstallSubscribers();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    notifyInstallSubscribers();
  });
}

function tampilkanBannerUpdate(waitingWorker?: ServiceWorker | null): void {
  if (updateBannerShown) return;
  updateBannerShown = true;

  Notification.info({
    id: UPDATE_NOTICE_ID,
    title: 'Tampilan baru Sorbit siap',
    content: 'Versi terbaru sudah terpasang di latar belakang. Muat ulang saat obrolan sedang luang.',
    duration: 0,
    position: 'bottomRight',
    btn: React.createElement(
      Button,
      {
        type: 'primary',
        size: 'small',
        onClick: () => {
          Notification.remove(UPDATE_NOTICE_ID);
          if (waitingWorker) {
            // oxlint-disable-next-line unicorn/require-post-message-target-origin
            waitingWorker.postMessage({ type: 'SKIP_WAITING' });
          }
          window.location.reload();
        },
      },
      'Muat Ulang'
    ),
  });
}

function isPwaRegistrationSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  if (isElectronDesktop() || !('serviceWorker' in navigator)) {
    return false;
  }

  const { protocol, hostname } = window.location;
  const isHttpOrigin = protocol === 'http:' || protocol === 'https:';
  if (!isHttpOrigin) {
    return false;
  }

  return window.isSecureContext || LOCALHOST_HOSTS.has(hostname);
}

async function cleanupServiceWorkersForApk(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((reg) => reg.unregister().catch(() => false)));
    }
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('sorbit-webui-'))
          .map((key) => caches.delete(key).catch(() => false))
      );
    }
  } catch {
    // Abaikan jika WebView membatasi akses Cache API
  }
}

export async function registerPwa(): Promise<ServiceWorkerRegistration | undefined> {
  // Di dalam APK Android (System WebView), jangan mendaftarkan Service Worker agar tidak
  // pernah mengunci cache index.html lama yang menyebabkan layar gelap setelah pembaruan UI.
  if (isAndroidApkWebView()) {
    void cleanupServiceWorkersForApk();
    return undefined;
  }

  attachInstallPromptListeners();
  if (!isPwaRegistrationSupported()) {
    return undefined;
  }

  try {
    const hadController = Boolean(navigator.serviceWorker.controller);
    const registration = await navigator.serviceWorker.register(SERVICE_WORKER_URL, { scope: './' });

    if (hadController && registration.waiting) {
      tampilkanBannerUpdate(registration.waiting);
    }

    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          tampilkanBannerUpdate(registration.waiting ?? installing);
        }
      });
    });

    // Poll for updates on every page load so a fixed SW reaches users without
    // waiting for the browser's own 24h update heuristic.
    registration.update().catch((): undefined => undefined);
    return registration;
  } catch (error) {
    console.warn('[PWA] Failed to register service worker:', error);
    return undefined;
  }
}

export default registerPwa;

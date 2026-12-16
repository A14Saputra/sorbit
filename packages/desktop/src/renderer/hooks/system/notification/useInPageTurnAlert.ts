/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { configService } from '@/common/config/configService';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { getSnapshotConversationName } from '@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync';
import { createBrowserNotificationController, truncateConversationName } from './browserNotificationCore';
import { playChime, shouldAlertInPage, startTitleBlink, vibrateDevice } from './inPageAlertCore';

/**
 * WebUI: saat agent selesai satu giliran atau meminta persetujuan dan tab sedang
 * tersembunyi, kedipkan judul tab, bunyikan nada singkat, dan getarkan perangkat.
 * Memakai saklar yang sama dengan notifikasi browser (system.notificationEnabled).
 * Tidak aktif di Electron, dan tidak dobel bila notifikasi browser sudah aktif.
 */
export const useInPageTurnAlert = (): void => {
  const { t } = useTranslation();

  useEffect(() => {
    if (isElectronDesktop() || typeof window === 'undefined') return;
    const streamEmitter = ipcBridge.conversation.responseStream;
    if (!streamEmitter) return;

    let stopBlink: (() => void) | null = null;

    // Chrome Android tidak mendukung `new Notification(...)` (wajib lewat service worker),
    // jadi di sana notifikasi browser bawaan tidak muncul. Anggap tidak aktif agar
    // pengingat dalam halaman tetap jalan.
    const isAndroid = /Android/i.test(navigator.userAgent);
    const browserNotificationActive = (): boolean =>
      !isAndroid && 'Notification' in window && window.isSecureContext && Notification.permission === 'granted';

    const controller = createBrowserNotificationController({
      shouldShow: () =>
        shouldAlertInPage({
          isElectron: isElectronDesktop(),
          settingEnabled: configService.get('system.notificationEnabled') !== false,
          documentHidden: document.hidden,
          browserNotificationActive: browserNotificationActive(),
        }),
      bodyFor: (kind, conversationId) => {
        const name = conversationId ? getSnapshotConversationName(conversationId) : undefined;
        if (kind === 'confirmation') {
          return name
            ? t('settings.browserNotification.bodyConfirmationNamed', { name: truncateConversationName(name) })
            : t('settings.browserNotification.bodyConfirmation');
        }
        return name
          ? t('settings.browserNotification.bodyTurnCompletedNamed', { name: truncateConversationName(name) })
          : t('settings.browserNotification.bodyTurnCompleted');
      },
      show: ({ body }) => {
        stopBlink?.();
        stopBlink = startTitleBlink(`● ${body}`);
        playChime();
        vibrateDevice();
      },
    });

    const dispose = streamEmitter.on(controller.onStreamMessage);
    return () => {
      dispose();
      stopBlink?.();
    };
  }, [t]);
};

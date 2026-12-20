/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { configService } from '@/common/config/configService';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { notifyNativeApk } from '@/renderer/utils/platform/sorbitNativeBridge';
import { getSnapshotConversationName } from '@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync';
import {
  createBrowserNotificationController,
  shouldShowNotification,
  truncateConversationName,
  type NotificationPermissionState,
} from './browserNotificationCore';

/**
 * WebUI-only: tampilkan notifikasi native APK Android (`SorbitNative.notify`),
 * Chrome Android (ServiceWorkerRegistration.showNotification), serta kirim ke
 * antrean notifikasi server / Telegram / Webhook saat agen selesai atau meminta izin.
 */
export const useBrowserNotification = (): void => {
  const navigate = useNavigate();
  const { t } = useTranslation();

  useEffect(() => {
    if (isElectronDesktop()) return;
    if (typeof window === 'undefined') return;

    const streamEmitter = ipcBridge.conversation.responseStream;
    if (!streamEmitter) return;

    const hasNotificationApi = 'Notification' in window;

    const controller = createBrowserNotificationController({
      shouldShow: () => {
        if (configService.get('system.notificationEnabled') === false) return false;
        if (!document.hidden) return false;
        return true;
      },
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
      show: ({ body, conversationId, kind }) => {
        const title = kind === 'confirmation' ? 'Sorbit — Butuh Izin' : 'Sorbit';
        const targetRoute = conversationId ? `/#/conversation/${conversationId}` : '/#/guid';
        const targetUrl = `.${targetRoute}`;

        // 1. Jalur utama di APK Android native (`Sorbit-v1.1+`): notifikasi Android asli.
        const sentNative = notifyNativeApk(title, body, targetRoute);

        // 2. Fallback browser Chrome Android / desktop (lewat Service Worker / Notification API).
        if (!sentNative) {
          const canShowBrowser =
            hasNotificationApi &&
            shouldShowNotification({
              isElectron: isElectronDesktop(),
              hasNotificationApi,
              isSecureContext: window.isSecureContext,
              permission: Notification.permission as NotificationPermissionState,
              settingEnabled: configService.get('system.notificationEnabled') !== false,
              documentHidden: document.hidden,
            });

          if (canShowBrowser) {
            if ('serviceWorker' in navigator) {
              void navigator.serviceWorker.ready
                .then((reg) =>
                  reg.showNotification(title, {
                    body,
                    icon: './pwa/icon-192.png',
                    badge: './pwa/icon-192.png',
                    tag: conversationId ? `sorbit-${conversationId}` : 'sorbit-turn',
                    data: { url: targetUrl },
                  })
                )
                .catch(() => {
                  try {
                    const notification = new Notification(title, { body });
                    notification.onclick = () => {
                      window.focus();
                      if (conversationId) void navigate(`/conversation/${conversationId}`);
                      notification.close();
                    };
                  } catch {
                    // Abaikan bila perangkat hanya mendukung SW notification
                  }
                });
            } else {
              try {
                const notification = new Notification(title, { body });
                notification.onclick = () => {
                  window.focus();
                  if (conversationId) void navigate(`/conversation/${conversationId}`);
                  notification.close();
                };
              } catch (error) {
                console.error('[useBrowserNotification] Failed to show notification:', error);
              }
            }
          }
        }

        // 3. Antrean notifikasi server + Telegram/Webhook opsional (sehingga poller background APK & Telegram tetap menerima).
        void fetch('/notifikasi-api/kirim', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ judul: title, pesan: body, rute: targetRoute }),
        }).catch((): undefined => undefined);
      },
    });

    const disposeStream = streamEmitter.on(controller.onStreamMessage);
    return () => {
      disposeStream();
    };
  }, [navigate, t]);
};

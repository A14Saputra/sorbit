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
import { getSnapshotConversationName } from '@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync';
import {
  createBrowserNotificationController,
  shouldShowNotification,
  truncateConversationName,
  type NotificationPermissionState,
} from './browserNotificationCore';

/**
 * WebUI-only: tampilkan notifikasi browser/HP (mendukung Chrome Android melalui
 * ServiceWorkerRegistration.showNotification) dan kirim notifikasi proaktif
 * Telegram/Webhook opsional saat agen selesai atau meminta persetujuan di latar belakang.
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
      show: ({ body, conversationId }) => {
        const targetUrl = conversationId ? `./#/conversation/${conversationId}` : './#/guid';

        // 1. Notifikasi native HP / desktop (Android Chrome wajib lewat Service Worker).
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
                reg.showNotification('Sorbit', {
                  body,
                  icon: './pwa/icon-192.png',
                  badge: './pwa/icon-192.png',
                  tag: conversationId ? `sorbit-${conversationId}` : 'sorbit-turn',
                  data: { url: targetUrl },
                })
              )
              .catch(() => {
                try {
                  const notification = new Notification('Sorbit', { body });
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
              const notification = new Notification('Sorbit', { body });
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

        // 2. Notifikasi proaktif server (Telegram / Webhook) bila diaktifkan di Pengaturan.
        void fetch('/notifikasi-api/kirim', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ judul: 'Sorbit', pesan: body }),
        }).catch((): undefined => undefined);
      },
    });

    const disposeStream = streamEmitter.on(controller.onStreamMessage);
    return () => {
      disposeStream();
    };
  }, [navigate, t]);
};

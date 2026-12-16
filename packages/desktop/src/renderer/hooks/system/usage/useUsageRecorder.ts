/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect } from 'react';
import { Message } from '@arco-design/web-react';
import { ipcBridge } from '@/common';
import { getSnapshotConversationName } from '@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync';
import { checkBudget, loadLedger, recordFrame, saveLedger, type UsageFrame } from '@/renderer/utils/usage/usageLedger';

/**
 * Mencatat pemakaian token & biaya dari frame `acp_context_usage` untuk semua
 * percakapan (bukan hanya yang sedang dibuka), lalu memunculkan peringatan bila
 * batas pemakaian terlewati. Hanya mencatat selama Sorbit terbuka di peramban.
 */
export const useUsageRecorder = (): void => {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const streamEmitter = ipcBridge.conversation.responseStream;
    if (!streamEmitter) return;

    const dispose = streamEmitter.on((message: { type?: string; conversation_id?: string; data?: unknown }) => {
      if (message?.type !== 'acp_context_usage' || !message.conversation_id) return;
      const frame = message.data as UsageFrame | undefined;
      if (!frame || typeof frame.used !== 'number') return;

      try {
        const now = Date.now();
        const name = getSnapshotConversationName(message.conversation_id);
        const { ledger, recorded } = recordFrame(loadLedger(), message.conversation_id, frame, now, name);
        if (!recorded) return;
        const alerts = checkBudget(ledger, now);
        saveLedger(ledger);
        for (const text of alerts) Message.warning({ content: text, duration: 8000 });
      } catch (error) {
        console.error('[useUsageRecorder] gagal mencatat pemakaian:', error);
      }
    });

    return () => {
      dispose();
    };
  }, []);
};

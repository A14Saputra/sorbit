/**
 * Broker Izin & Konfirmasi Interaktif (`@sorbit/core` Fase 3).
 *
 * Menjembatani permintaan izin JSON-RPC `session/request_permission` dari agen ACP
 * (seperti `agy` atau `hermes`) ke antarmuka WebUI/APK via WebSocket `message.stream`
 * (`acp_permission`) dan endpoint REST `/api/conversations/:id/confirmations`.
 *
 * Mendukung:
 * - Auto-approve bila mode percakapan otonom (`yolo` / `bypassPermissions` / `dontAsk`)
 *   atau sudah disetujui permanen per sesi (`always_allow`).
 * - Resolusi pilihan user (`allow_once`, `allow_always`, `reject_once`, dst.) dan pembersihan
 *   kartu izin via event WS `confirmation.remove`.
 */

import crypto from 'node:crypto';
import type { SorbitWsHub } from '../ws/hub.js';

export type AcpPermissionOption = {
  optionId: string;
  name?: string;
  kind?: string;
};

export type AcpPermissionRequestInput = {
  sessionId?: string;
  toolCall?: {
    toolCallId?: string;
    title?: string;
    kind?: string;
    rawInput?: Record<string, unknown>;
  };
  options?: AcpPermissionOption[];
};

export type AcpPermissionOutcome =
  | { outcome: { outcome: 'selected'; optionId: string } }
  | { outcome: { outcome: 'cancelled' } };

export type PendingConfirmationDto = {
  id: string;
  call_id: string;
  title?: string;
  action?: string;
  description: string;
  command_type?: string;
  options: Array<{
    label: string;
    value: string;
  }>;
};

type PendingEntry = {
  id: string;
  callId: string;
  conversationId: string;
  userId: string;
  action: string;
  commandType?: string;
  dto: PendingConfirmationDto;
  resolve: (result: AcpPermissionOutcome) => void;
};

const AUTONOMOUS_MODES = new Set(['yolo', 'bypasspermissions', 'dontask', 'auto_approve', 'auto-approve']);

function extractCommandType(rawInput: Record<string, unknown> | undefined): string | undefined {
  if (!rawInput) return undefined;
  const cmd = rawInput.command ?? rawInput.CommandLine ?? rawInput.cmd;
  if (typeof cmd !== 'string' || !cmd.trim()) return undefined;
  const firstToken = cmd.trim().split(/\s+/)[0] ?? '';
  return firstToken.replace(/^.*\//, '') || undefined;
}

function pickAutonomousOption(options: AcpPermissionOption[]): string | null {
  if (options.length === 0) return null;
  const preferred =
    options.find((o) => o.kind === 'allow_always') ??
    options.find((o) => o.kind === 'allow_once') ??
    options.find((o) => /allow|proceed|approve|yes/i.test(o.optionId) || /allow|proceed|approve/i.test(o.name ?? '')) ??
    options[0];
  return preferred?.optionId ?? null;
}

function isAllowDecision(optionId: string): boolean {
  return !/reject|deny|cancel|abort|decline/i.test(optionId);
}

export class SorbitPermissionBroker {
  private readonly pendingByConv = new Map<string, Map<string, PendingEntry>>();
  private readonly approvedKeysByConv = new Map<string, Set<string>>();
  private readonly autonomousConvs = new Set<string>();

  constructor(private readonly wsHub: SorbitWsHub) {}

  setAutonomous(conversationId: string, enabled: boolean): void {
    if (enabled) this.autonomousConvs.add(conversationId);
    else this.autonomousConvs.delete(conversationId);
  }

  private approvalKey(action: string, commandType?: string): string {
    return `${action.toLowerCase()}::${(commandType ?? '*').toLowerCase()}`;
  }

  isApproved(conversationId: string, action: string, commandType?: string): boolean {
    const set = this.approvedKeysByConv.get(conversationId);
    if (!set) return false;
    return set.has('*::*') || set.has(this.approvalKey(action, commandType)) || set.has(this.approvalKey(action));
  }

  markApproved(conversationId: string, action: string, commandType?: string): void {
    let set = this.approvedKeysByConv.get(conversationId);
    if (!set) {
      set = new Set<string>();
      this.approvedKeysByConv.set(conversationId, set);
    }
    set.add(this.approvalKey(action, commandType));
  }

  pendingCount(conversationId: string): number {
    return this.pendingByConv.get(conversationId)?.size ?? 0;
  }

  listPending(conversationId: string): PendingConfirmationDto[] {
    const map = this.pendingByConv.get(conversationId);
    if (!map) return [];
    return [...map.values()].map((entry) => entry.dto);
  }

  async requestPermission(
    conversationId: string,
    userId: string,
    input: AcpPermissionRequestInput,
    currentMode?: string
  ): Promise<AcpPermissionOutcome> {
    const options = Array.isArray(input.options) ? input.options : [];
    const action = input.toolCall?.kind || 'execute';
    const commandType = extractCommandType(input.toolCall?.rawInput);
    const modeNorm = (currentMode ?? '').trim().toLowerCase();

    // Auto-approve untuk mode otonom, jadwal otonom aktif, atau keputusan always_allow dalam sesi yang sama
    const isAutonomous =
      this.autonomousConvs.has(conversationId) ||
      AUTONOMOUS_MODES.has(modeNorm) ||
      (modeNorm === 'accept-edits' && (action === 'edit' || action === 'read')) ||
      this.isApproved(conversationId, action, commandType);

    if (isAutonomous) {
      const autoOption = pickAutonomousOption(options);
      if (autoOption) {
        return { outcome: { outcome: 'selected', optionId: autoOption } };
      }
    }

    const callId = input.toolCall?.toolCallId || `perm_${crypto.randomBytes(6).toString('hex')}`;
    const msgId = `confirm_${callId}`;
    const title = input.toolCall?.title || 'Konfirmasi Tindakan Agen';
    const description =
      typeof input.toolCall?.rawInput?.command === 'string'
        ? input.toolCall.rawInput.command
        : typeof input.toolCall?.rawInput?.CommandLine === 'string'
          ? input.toolCall.rawInput.CommandLine
          : title;

    const dto: PendingConfirmationDto = {
      id: msgId,
      call_id: callId,
      title,
      action,
      description,
      ...(commandType ? { command_type: commandType } : {}),
      options: options.map((opt) => ({
        label: opt.name || opt.optionId,
        value: opt.optionId,
      })),
    };

    return new Promise<AcpPermissionOutcome>((resolve) => {
      let convMap = this.pendingByConv.get(conversationId);
      if (!convMap) {
        convMap = new Map<string, PendingEntry>();
        this.pendingByConv.set(conversationId, convMap);
      }
      const entry: PendingEntry = {
        id: msgId,
        callId,
        conversationId,
        userId,
        action,
        commandType,
        dto,
        resolve,
      };
      convMap.set(callId, entry);

      // Kirim kartu izin via WebSocket `message.stream` (acp_permission)
      this.wsHub.emitToUser(userId, 'message.stream', {
        type: 'acp_permission',
        msg_id: msgId,
        conversation_id: conversationId,
        created_at: Date.now(),
        position: 'left',
        status: 'pending',
        data: {
          sessionId: input.sessionId ?? conversationId,
          call_id: callId,
          id: msgId,
          title,
          description,
          action,
          toolCall: input.toolCall ?? { toolCallId: callId, title, kind: action },
          options,
        },
      });
    });
  }

  confirm(conversationId: string, callId: string, optionId: string, alwaysAllow = false): boolean {
    const convMap = this.pendingByConv.get(conversationId);
    if (!convMap) return false;
    const entry = convMap.get(callId) ?? [...convMap.values()].find((e) => e.id === callId);
    if (!entry) return false;

    convMap.delete(entry.callId);
    if (convMap.size === 0) {
      this.pendingByConv.delete(conversationId);
    }

    if ((alwaysAllow || /always/i.test(optionId)) && isAllowDecision(optionId)) {
      this.markApproved(conversationId, entry.action, entry.commandType);
    }

    this.wsHub.emitToUser(entry.userId, 'confirmation.remove', {
      conversation_id: conversationId,
      id: entry.id,
    });

    if (/cancel/i.test(optionId)) {
      entry.resolve({ outcome: { outcome: 'cancelled' } });
    } else {
      entry.resolve({ outcome: { outcome: 'selected', optionId } });
    }
    return true;
  }

  cancelAllForConversation(conversationId: string): void {
    const convMap = this.pendingByConv.get(conversationId);
    if (!convMap) return;
    this.pendingByConv.delete(conversationId);
    for (const entry of convMap.values()) {
      this.wsHub.emitToUser(entry.userId, 'confirmation.remove', {
        conversation_id: conversationId,
        id: entry.id,
      });
      entry.resolve({ outcome: { outcome: 'cancelled' } });
    }
  }

  clearConversation(conversationId: string): void {
    this.cancelAllForConversation(conversationId);
    this.approvedKeysByConv.delete(conversationId);
  }
}

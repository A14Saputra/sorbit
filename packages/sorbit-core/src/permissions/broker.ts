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
  optionId?: string;
  option_id?: string;
  name?: string;
  kind?: string;
};

export type AcpPermissionRequestInput = {
  sessionId?: string;
  session_id?: string;
  toolCall?: {
    toolCallId?: string;
    tool_call_id?: string;
    title?: string;
    kind?: string;
    rawInput?: Record<string, unknown>;
    raw_input?: Record<string, unknown>;
  };
  tool_call?: {
    toolCallId?: string;
    tool_call_id?: string;
    title?: string;
    kind?: string;
    rawInput?: Record<string, unknown>;
    raw_input?: Record<string, unknown>;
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

export function isAutonomousMode(mode?: string | null): boolean {
  if (!mode) return false;
  return AUTONOMOUS_MODES.has(mode.trim().toLowerCase());
}

function getOptionId(opt: AcpPermissionOption): string {
  return (opt.optionId ?? opt.option_id ?? '').trim();
}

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
    options.find(
      (o) => /allow|proceed|approve|yes/i.test(getOptionId(o)) || /allow|proceed|approve/i.test(o.name ?? '')
    ) ??
    options[0];
  const id = preferred ? getOptionId(preferred) : '';
  return id || null;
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
    const tc = input.toolCall ?? input.tool_call;
    const rawInput = tc?.rawInput ?? tc?.raw_input;
    const action = tc?.kind || 'execute';
    const commandType = extractCommandType(rawInput);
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

    const callId = tc?.toolCallId || tc?.tool_call_id || `perm_${crypto.randomBytes(6).toString('hex')}`;
    const msgId = `confirm_${callId}`;
    const title = tc?.title || 'Konfirmasi Tindakan Agen';
    const description =
      typeof rawInput?.command === 'string'
        ? rawInput.command
        : typeof rawInput?.CommandLine === 'string'
          ? rawInput.CommandLine
          : title;

    const optionsSnake = options.map((opt, idx) => {
      const optId = getOptionId(opt) || `option_${idx}`;
      return {
        option_id: optId,
        name: opt.name || optId,
        kind: opt.kind || (/reject|deny|cancel|abort|decline/i.test(optId) ? 'reject_once' : 'allow_once'),
      };
    });

    const toolCallSnake = {
      tool_call_id: callId,
      title,
      kind: action,
      ...(rawInput ? { raw_input: rawInput } : {}),
    };

    const dto: PendingConfirmationDto = {
      id: msgId,
      call_id: callId,
      title,
      action,
      description,
      ...(commandType ? { command_type: commandType } : {}),
      options: optionsSnake.map((opt) => ({
        label: opt.name,
        value: opt.option_id,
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

      // Kirim kartu izin via WebSocket `message.stream` (acp_permission) sesuai kontrak MessageAcpPermission.tsx
      this.wsHub.emitToUser(userId, 'message.stream', {
        type: 'acp_permission',
        msg_id: msgId,
        conversation_id: conversationId,
        created_at: Date.now(),
        position: 'left',
        status: 'pending',
        data: {
          session_id: input.sessionId ?? input.session_id ?? conversationId,
          tool_call: toolCallSnake,
          options: optionsSnake,
          call_id: callId,
          id: msgId,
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

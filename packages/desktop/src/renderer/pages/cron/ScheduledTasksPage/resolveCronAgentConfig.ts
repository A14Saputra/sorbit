/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ICronAgentConfigWrite } from '@/common/adapter/ipcBridge';
import { isAionrsAssistant, type Assistant } from '@/common/types/agent/assistantTypes';
import { resolveAssistantName } from '@renderer/utils/model/assistantDisplay';

type SelectedAionrsProvider = {
  id?: string;
  name?: string;
};

type ResolveCronAgentConfigInput = {
  agentValue: string;
  presetAssistants: Assistant[];
  selectedAionrsProvider?: SelectedAionrsProvider;
  model_id?: string;
  config_options?: Record<string, string>;
  workspace?: string;
  localeKey?: string;
  getMode: (assistant: Assistant) => string | undefined;
  aionrsModelRequiredMessage: string;
};

type ResolveCronAgentConfigResult = {
  agent_config: ICronAgentConfigWrite | undefined;
};

const AUTONOMOUS_MODE_PRIORITY = [
  'yolo',
  'bypasspermissions',
  'bypass',
  'agent-full-access',
  'session',
  'auto',
  'accept-edits',
];

/**
 * Memilih ID mode paling otonom (tanpa tanya) yang benar-benar didukung agen,
 * agar tugas terjadwal untuk Hermes (`session`), Claude (`bypassPermissions`),
 * Codex (`agent-full-access`), maupun Antigravity (`accept-edits`) tidak gagal
 * akibat fallback hardcoded `'yolo'`.
 */
export function resolveBestAutonomousMode(agent?: {
  yolo_id?: string | null;
  available_modes?: unknown;
  backend?: string | null;
}): string {
  if (agent?.yolo_id && agent.yolo_id.trim()) {
    return agent.yolo_id.trim();
  }

  const raw = agent?.available_modes as
    | { available_modes?: Array<{ id?: string; name?: string }> }
    | Array<{ id?: string; name?: string }>
    | undefined;
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.available_modes) ? raw.available_modes : [];
  const modes = list
    .map((m) => ({
      id: typeof m?.id === 'string' ? m.id.trim() : '',
      name: typeof m?.name === 'string' ? m.name.trim() : '',
    }))
    .filter((m) => m.id.length > 0);

  if (modes.length > 0) {
    for (const candidate of AUTONOMOUS_MODE_PRIORITY) {
      const hit = modes.find((m) => m.id.toLowerCase() === candidate);
      if (hit) return hit.id;
    }
    const byName = modes.find((m) => /don'?t\s+ask|full\s*auto|bypass|yolo/i.test(m.name));
    if (byName) return byName.id;
  }

  if (agent?.backend?.toLowerCase() === 'hermes') {
    return 'session';
  }
  return 'yolo';
}

export function resolveCronAgentConfig(input: ResolveCronAgentConfigInput): ResolveCronAgentConfigResult {
  const {
    agentValue,
    presetAssistants,
    selectedAionrsProvider,
    model_id,
    config_options,
    workspace,
    localeKey = 'en-US',
    getMode,
    aionrsModelRequiredMessage,
  } = input;

  const colonIdx = agentValue.indexOf(':');
  const prefixedId = colonIdx >= 0 ? agentValue.substring(colonIdx + 1) : agentValue;
  const assistantSelection = presetAssistants.find((item) => item.id === prefixedId || item.id === agentValue);
  if (!assistantSelection) {
    throw new Error('assistant_id is required');
  }

  let agent_config: ICronAgentConfigWrite | undefined;

  const assistant = assistantSelection;
  const assistantName = resolveAssistantName(assistant, localeKey, assistant.name);
  const mode = getMode(assistant);

  if (isAionrsAssistant(assistant)) {
    if (!selectedAionrsProvider?.id || !model_id) {
      throw new Error(aionrsModelRequiredMessage);
    }
    agent_config = {
      name: assistantName,
      assistant_id: assistant.id,
      mode,
      model_id,
      model: {
        provider_id: selectedAionrsProvider.id,
        model: model_id,
        use_model: model_id,
      },
      workspace,
    };
  } else {
    agent_config = {
      name: assistantName,
      assistant_id: assistant.id,
      mode,
      model_id,
      config_options,
      workspace,
    };
  }

  return { agent_config };
}

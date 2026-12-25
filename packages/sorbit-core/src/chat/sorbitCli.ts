/**
 * Mesin Streaming LLM Langsung `Sorbit CLI` (`aionrs` / `sorbit-cli`) (`@sorbit/core` Fase 3).
 *
 * Mengambil konfigurasi penyedia model & API key terenkripsi AES-256-GCM dari tabel `providers`,
 * lalu melakukan streaming SSE (OpenAI-compatible / Anthropic / Gemini) langsung ke
 * WebSocket `message.stream` & menyimpan hasilnya ke tabel `messages`.
 */

import crypto from 'node:crypto';
import type { ConversationRow, RuntimeSummaryDto } from '../acp/manager.js';
import type { SorbitDb } from '../db/sqlite.js';
import { decryptProviderSecret } from '../providers/crypto.js';
import type { SorbitWsHub } from '../ws/hub.js';

type ProviderRow = {
  id: string;
  platform: string;
  name: string;
  base_url: string;
  api_key_encrypted: string;
  models: string;
  enabled: number;
};

type ChatMessageHistoryRow = {
  type: string;
  position: string | null;
  content: string;
};

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function buildChatHistory(db: SorbitDb, conversationId: string): Array<{ role: 'user' | 'assistant'; content: string }> {
  const rows = db
    .prepare(
      `SELECT type, position, content FROM messages
       WHERE conversation_id = ? AND type = 'text' AND hidden = 0
       ORDER BY created_at ASC LIMIT 40`
    )
    .all<ChatMessageHistoryRow>(conversationId);
  const out: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const r of rows) {
    const parsed = parseJson<{ content?: string }>(r.content, {});
    const text = typeof parsed.content === 'string' ? parsed.content : '';
    if (!text) continue;
    out.push({
      role: r.position === 'right' ? 'user' : 'assistant',
      content: text,
    });
  }
  return out;
}

function resolveOpenAiChatUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

async function consumeSseLines(
  body: ReadableStream<Uint8Array>,
  onDataLine: (data: string) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const pump = async (): Promise<void> => {
    const { done, value } = await reader.read();
    if (done) return;
    buf += decoder.decode(value, { stream: true });
    let nl = buf.indexOf('\n');
    while (nl >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line.startsWith('data:')) {
        const data = line.slice(5).trim();
        if (data && data !== '[DONE]') {
          onDataLine(data);
        }
      }
      nl = buf.indexOf('\n');
    }
    return pump();
  };
  await pump();
}

export class SorbitCliEngine {
  private readonly activeControllers = new Map<string, { turnId: string; controller: AbortController }>();

  constructor(
    private readonly wsHub: SorbitWsHub,
    private readonly dataDir: string
  ) {}

  get activeCount(): number {
    return this.activeControllers.size;
  }

  getRuntimeSummary(conversationId: string): RuntimeSummaryDto {
    const active = this.activeControllers.get(conversationId);
    if (!active) {
      return {
        state: 'idle',
        can_send_message: true,
        has_task: false,
        task_status: 'finished',
        is_processing: false,
        pending_confirmations: 0,
        turn_id: null,
        supports_midturn_delivery: false,
      };
    }
    return {
      state: 'running',
      can_send_message: false,
      has_task: true,
      task_status: 'running',
      is_processing: true,
      pending_confirmations: 0,
      turn_id: active.turnId,
      supports_midturn_delivery: false,
    };
  }

  cancel(conversationId: string): RuntimeSummaryDto {
    const active = this.activeControllers.get(conversationId);
    if (active) {
      active.controller.abort();
      this.activeControllers.delete(conversationId);
    }
    return this.getRuntimeSummary(conversationId);
  }

  private resolveProviderAndModel(
    db: SorbitDb,
    conv: ConversationRow
  ): { provider: ProviderRow; model: string; apiKey: string } {
    const modelObj = parseJson<{ provider_id?: string; id?: string; model?: string; use_model?: string } | null>(
      conv.model,
      null
    );
    const providerId = modelObj?.provider_id || modelObj?.id || '';
    let provider: ProviderRow | undefined;
    if (providerId) {
      provider = db.prepare('SELECT * FROM providers WHERE id = ? LIMIT 1').get<ProviderRow>(providerId);
    }
    if (!provider) {
      provider = db.prepare('SELECT * FROM providers WHERE enabled = 1 ORDER BY created_at ASC LIMIT 1').get<ProviderRow>();
    }
    if (!provider) {
      throw new Error('Belum ada penyedia model aktif untuk Sorbit CLI. Tambahkan provider di Pengaturan → Model.');
    }
    const providerModels = parseJson<string[]>(provider.models, []);
    const model = modelObj?.use_model || modelObj?.model || providerModels[0] || '';
    if (!model) {
      throw new Error(`Provider ${provider.name} belum memiliki daftar model.`);
    }
    const apiKey = decryptProviderSecret(provider.api_key_encrypted, this.dataDir);
    return { provider, model, apiKey };
  }

  async sendPrompt(db: SorbitDb, conv: ConversationRow, userId: string): Promise<{ turnId: string }> {
    if (this.activeControllers.has(conv.id)) {
      throw new Error('Sorbit CLI masih memproses jawaban sebelumnya.');
    }
    const { provider, model, apiKey } = this.resolveProviderAndModel(db, conv);
    const turnId = `turn_${crypto.randomBytes(4).toString('hex')}`;
    const msgId = crypto.randomBytes(4).toString('hex');
    const controller = new AbortController();
    this.activeControllers.set(conv.id, { turnId, controller });

    const createdAt = Date.now();
    db.prepare("UPDATE conversations SET status = 'running', updated_at = ? WHERE id = ?").run(createdAt, conv.id);

    this.wsHub.emitToUser(userId, 'message.stream', {
      type: 'start',
      msg_id: turnId,
      turn_id: turnId,
      conversation_id: conv.id,
      created_at: createdAt,
      data: { turn_id: turnId },
    });

    const history = buildChatHistory(db, conv.id);
    const snapshot = db
      .prepare('SELECT rules_content FROM conversation_assistant_snapshots WHERE conversation_id = ? LIMIT 1')
      .get<{ rules_content: string }>(conv.id);
    const systemPrompt = snapshot?.rules_content?.trim() || '';

    void (async () => {
      let fullText = '';
      let finalStatus: 'finished' | 'error' = 'finished';
      let detail = '';

      const emitChunk = (delta: string) => {
        if (!delta) return;
        fullText += delta;
        this.wsHub.emitToUser(userId, 'message.stream', {
          type: 'content',
          msg_id: msgId,
          turn_id: turnId,
          conversation_id: conv.id,
          created_at: createdAt,
          position: 'left',
          status: 'work',
          data: delta,
        });
      };

      try {
        const lowerPlatform = provider.platform.toLowerCase();
        const lowerUrl = provider.base_url.toLowerCase();

        if (lowerPlatform.includes('anthropic') || lowerUrl.includes('anthropic.com')) {
          const url = `${provider.base_url.trim().replace(/\/+$/, '').replace(/\/v1$/, '')}/v1/messages`;
          const res = await fetch(url, {
            method: 'POST',
            signal: controller.signal,
            headers: {
              'content-type': 'application/json',
              'x-api-key': apiKey,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({
              model,
              max_tokens: 4096,
              stream: true,
              ...(systemPrompt ? { system: systemPrompt } : {}),
              messages: history,
            }),
          });
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} dari provider Anthropic`);
          await consumeSseLines(res.body, (data) => {
            try {
              const ev = JSON.parse(data) as { delta?: { text?: string } };
              if (ev.delta?.text) emitChunk(ev.delta.text);
            } catch {
              // abaikan baris non-JSON
            }
          });
        } else if (lowerPlatform.includes('gemini') || lowerUrl.includes('generativelanguage.googleapis.com')) {
          const cleanBase = provider.base_url.trim().replace(/\/+$/, '').replace(/\/v1beta$/, '');
          const url = `${cleanBase}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
          const res = await fetch(url, {
            method: 'POST',
            signal: controller.signal,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
              contents: history.map((m) => ({
                role: m.role === 'assistant' ? 'model' : 'user',
                parts: [{ text: m.content }],
              })),
            }),
          });
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} dari provider Gemini`);
          await consumeSseLines(res.body, (data) => {
            try {
              const ev = JSON.parse(data) as {
                candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
              };
              const text = ev.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
              if (text) emitChunk(text);
            } catch {
              // abaikan
            }
          });
        } else {
          // OpenAI-compatible SSE streaming
          const url = resolveOpenAiChatUrl(provider.base_url);
          const messages = [
            ...(systemPrompt ? [{ role: 'system' as const, content: systemPrompt }] : []),
            ...history,
          ];
          const res = await fetch(url, {
            method: 'POST',
            signal: controller.signal,
            headers: {
              'content-type': 'application/json',
              ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
            },
            body: JSON.stringify({ model, stream: true, messages }),
          });
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} dari provider ${provider.name}`);
          await consumeSseLines(res.body, (data) => {
            try {
              const ev = JSON.parse(data) as {
                choices?: Array<{ delta?: { content?: string } }>;
              };
              const text = ev.choices?.[0]?.delta?.content ?? '';
              if (text) emitChunk(text);
            } catch {
              // abaikan
            }
          });
        }

        if (fullText.length > 0) {
          db.prepare(
            `INSERT INTO messages (id, conversation_id, msg_id, type, content, position, status, hidden, created_at)
             VALUES (?, ?, ?, 'text', ?, 'left', 'finish', 0, ?)`
          ).run(msgId, conv.id, msgId, JSON.stringify({ content: fullText }), createdAt);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          finalStatus = 'error';
          detail = err instanceof Error ? err.message : String(err);
          const errId = crypto.randomBytes(4).toString('hex');
          db.prepare(
            `INSERT INTO messages (id, conversation_id, msg_id, type, content, position, status, hidden, created_at)
             VALUES (?, ?, ?, 'tips', ?, 'center', 'error', 0, ?)`
          ).run(errId, conv.id, errId, JSON.stringify({ content: detail, type: 'error' }), Date.now());
          this.wsHub.emitToUser(userId, 'message.stream', {
            type: 'error',
            msg_id: errId,
            turn_id: turnId,
            conversation_id: conv.id,
            created_at: Date.now(),
            data: { message: detail },
          });
        }
      } finally {
        this.activeControllers.delete(conv.id);
        const doneAt = Date.now();
        db.prepare("UPDATE conversations SET status = 'finished', updated_at = ? WHERE id = ?").run(doneAt, conv.id);

        this.wsHub.emitToUser(userId, 'message.stream', {
          type: 'finish',
          msg_id: turnId,
          turn_id: turnId,
          conversation_id: conv.id,
          created_at: doneAt,
          data: { status: finalStatus, detail },
        });
        this.wsHub.emitToUser(userId, 'turn.completed', {
          session_id: conv.id,
          conversation_id: conv.id,
          turn_id: turnId,
          status: 'finished',
          state: finalStatus === 'error' ? 'error' : 'ai_waiting_input',
          detail,
          can_send_message: true,
          runtime: this.getRuntimeSummary(conv.id),
          workspace: '',
          model: { platform: provider.platform, name: provider.name, use_model: model },
          last_message: { id: msgId, type: 'text', content: { content: fullText }, status: 'finish', created_at: doneAt },
        });
        this.wsHub.emitToUser(userId, 'conversation.listChanged', {
          conversation_id: conv.id,
          action: 'updated',
        });
      }
    })();

    return { turnId };
  }
}

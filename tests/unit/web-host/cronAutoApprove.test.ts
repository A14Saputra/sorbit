import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bacaKonfigCronOtonom,
  mulaiDaemonCronOtonom,
  pilihOpsiSetuju,
  sedangEksekusiTugasTerjadwal,
  simpanKonfigCronOtonom,
} from '../../../packages/web-host/src/cronAutoApprove';
import { bacaAntreanNotifikasi } from '../../../packages/web-host/src/notifikasi';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('cronAutoApprove helpers', () => {
  it('picks allow options in priority order and strictly rejects deny/cancel', () => {
    expect(
      pilihOpsiSetuju([
        { label: 'Deny', value: 'deny' },
        { label: 'Allow', value: 'allow' },
      ])
    ).toBe('allow');

    expect(
      pilihOpsiSetuju([
        { label: 'Allow once', value: 'allow_once' },
        { label: 'Allow always', value: 'allow_always' },
        { label: 'Reject', value: 'reject_once' },
      ])
    ).toBe('allow_always');

    expect(
      pilihOpsiSetuju([
        { label: 'Deny', value: 'deny' },
        { label: 'Cancel', value: 'cancel' },
      ])
    ).toBeNull();
  });

  it('detects active scheduled task turns and rejects manual user turns or stale triggers', () => {
    const now = 2_000_000_000;
    expect(
      sedangEksekusiTugasTerjadwal(
        [
          { type: 'text', position: 'right', created_at: now - 60_000, content: { content: 'Halo manual' } },
          {
            type: 'text',
            position: 'right',
            created_at: now - 10_000,
            content: { content: '[Scheduled Task Execution]\nTask: Freelance' },
          },
          { type: 'acp_tool_call', position: 'left', created_at: now - 5_000, content: {} },
        ],
        now
      )
    ).toBe(true);

    // User sent a manual follow-up after the scheduled task
    expect(
      sedangEksekusiTugasTerjadwal(
        [
          {
            type: 'text',
            position: 'right',
            created_at: now - 120_000,
            content: { content: '[Scheduled Task Execution]\nTask: Freelance' },
          },
          { type: 'text', position: 'right', created_at: now - 5_000, content: { content: 'Tolong cek file lain' } },
        ],
        now
      )
    ).toBe(false);

    // Scheduled trigger older than active window (45 min)
    expect(
      sedangEksekusiTugasTerjadwal(
        [
          {
            type: 'text',
            position: 'right',
            created_at: now - 60 * 60 * 1000,
            content: { content: '[Scheduled Task Execution]\nTask: Old' },
          },
        ],
        now
      )
    ).toBe(false);
  });
});

describe('mulaiDaemonCronOtonom daemon tick', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'sorbit-cron-otonom-'));
  });

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('auto-approves pending confirmations for active scheduled runs and queues APK notification on completion', async () => {
    const now = 2_000_000_000;
    const confirmedCalls: Array<{ url: string; body: unknown }> = [];
    let currentLastRun = 1_999_000_000;
    let pendingConfirmations = [
      {
        id: 'call_1288',
        call_id: 'call_1288',
        title: 'File ../tim-freelance-coding/laporan/kandidat.md',
        options: [
          { label: 'Allow', value: 'allow' },
          { label: 'Deny', value: 'deny' },
        ],
      },
    ];

    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/cron/jobs')) {
        return jsonResponse({
          success: true,
          data: [
            {
              id: 'cron_freelance',
              name: 'Pilihan Proyek Freelance Harian',
              enabled: true,
              target: { execution_mode: 'existing' },
              metadata: { conversation_id: 'conv_6591' },
              state: { last_run_at_ms: currentLastRun, last_status: 'ok' },
            },
          ],
        });
      }
      if (url.endsWith('/api/conversations/conv_6591/confirmations')) {
        return jsonResponse({ success: true, data: pendingConfirmations });
      }
      if (url.includes('/api/conversations/conv_6591/messages')) {
        return jsonResponse({
          success: true,
          data: {
            items: [
              {
                id: 'm1',
                type: 'text',
                position: 'right',
                created_at: now - 30_000,
                content: { content: '[Scheduled Task Execution]\nTask: Freelance' },
              },
              {
                id: 'm2',
                type: 'text',
                position: 'left',
                created_at: now - 2_000,
                content: { content: '### Laporan Harian\nDitemukan 3 proyek cocok untuk Bos.' },
              },
            ],
          },
        });
      }
      if (url.includes('/confirmations/call_1288/confirm') && init?.method === 'POST') {
        confirmedCalls.push({ url, body: JSON.parse(String(init.body)) });
        pendingConfirmations = [];
        return jsonResponse({ success: true });
      }
      return jsonResponse({ success: false }, 404);
    }) as unknown as typeof fetch;

    const daemon = mulaiDaemonCronOtonom({
      backendPort: 19999,
      dataDir: tmpDir,
      pollIntervalMs: 0,
      fetchFn: mockFetch,
      nowFn: () => now,
    });

    // Tick 1: initializes baseline lastRun & auto-approves the pending confirmation
    const r1 = await daemon.tick();
    expect(r1.approved).toBe(1);
    expect(r1.notified).toBe(0);
    expect(confirmedCalls).toHaveLength(1);
    expect(confirmedCalls[0].body).toEqual({ msg_id: 'call_1288', data: 'allow' });
    expect(daemon.getStats().totalAutoApproved).toBe(1);

    // Tick 2: job finishes (last_run_at_ms advances) -> queues APK notification
    currentLastRun = now;
    const r2 = await daemon.tick();
    expect(r2.notified).toBe(1);
    const queue = await bacaAntreanNotifikasi(tmpDir);
    expect(queue).toHaveLength(1);
    expect(queue[0].judul).toContain('Pilihan Proyek Freelance Harian');
    expect(queue[0].pesan).toContain('Ditemukan 3 proyek cocok');
    expect(queue[0].rute).toBe('/conversation/conv_6591');

    daemon.stop();
  });

  it('respects disabledJobIds opt-out and never auto-approves disabled jobs', async () => {
    await simpanKonfigCronOtonom(tmpDir, { disabledJobIds: ['cron_optout'] });
    expect((await bacaKonfigCronOtonom(tmpDir)).disabledJobIds).toEqual(['cron_optout']);

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/cron/jobs')) {
        return jsonResponse({
          success: true,
          data: [
            {
              id: 'cron_optout',
              name: 'Manual Approval Task',
              enabled: true,
              target: { execution_mode: 'new_conversation' },
              state: { last_run_at_ms: 0 },
            },
          ],
        });
      }
      throw new Error(`Should not query confirmations for disabled job: ${url}`);
    }) as unknown as typeof fetch;

    const daemon = mulaiDaemonCronOtonom({
      backendPort: 19999,
      dataDir: tmpDir,
      pollIntervalMs: 0,
      fetchFn: mockFetch,
    });

    const res = await daemon.tick();
    expect(res.approved).toBe(0);
    daemon.stop();
  });
});

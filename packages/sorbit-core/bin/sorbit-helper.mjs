#!/usr/bin/env node
/**
 * sorbit-helper — CLI Koordinasi Tim Asli Sorbit (Pengganti biner `$AIONUI_HELPER_BIN`).
 *
 * Berbicara dengan `/api/internal/team-helper` di server `@sorbit/core` lewat HTTP loopback
 * menggunakan token sesi ephemereal (`SORBIT_HELPER_TOKEN`).
 *
 * Contoh:
 *   printf '{}' | sorbit-helper team members
 *   printf '{}' | sorbit-helper team read-messages
 *   printf '{"to":"slot-id","message":"halo"}' | sorbit-helper team send-message
 *   printf '{"subject":"Uji"}' | sorbit-helper team task create
 *   printf '{"task_id":"...","status":"completed"}' | sorbit-helper team task update
 *   printf '{}' | sorbit-helper team task list
 */

const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h') || args[1] === 'help' || args.length === 0) {
  console.log(
    JSON.stringify(
      {
        cli: 'sorbit-helper',
        commands: [
          'team members',
          'team read-messages',
          'team send-message',
          'team task create',
          'team task update',
          'team task list',
          'team capabilities',
          'team help',
        ],
      },
      null,
      2
    )
  );
  process.exit(0);
}

if (args[0] === 'team' && args[1] === 'capabilities') {
  console.log(
    JSON.stringify({
      success: true,
      data: {
        commands: ['members', 'read-messages', 'send-message', 'task create', 'task update', 'task list'],
      },
    })
  );
  process.exit(0);
}

const helperUrl = process.env.SORBIT_HELPER_URL || 'http://127.0.0.1:8788/api/internal/team-helper';
const helperToken = process.env.SORBIT_HELPER_TOKEN || '';
const teamId = process.env.SORBIT_TEAM_ID || '';
const slotId = process.env.SORBIT_SLOT_ID || '';

let command = '';
if (args[0] === 'team') {
  if (args[1] === 'task' && args[2]) {
    command = `task-${args[2]}`;
  } else if (args[1]) {
    command = args[1];
  }
}

async function readStdin() {
  if (process.stdin.isTTY) return {};
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

async function main() {
  const payload = await readStdin();
  const res = await fetch(helperUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-sorbit-helper-token': helperToken,
    },
    body: JSON.stringify({
      command,
      team_id: payload.team_id || teamId,
      slot_id: payload.slot_id || slotId,
      args: payload,
    }),
  });
  const text = await res.text();
  process.stdout.write(`${text}\n`);
  process.exit(res.ok ? 0 : 1);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});

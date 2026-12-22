import { describe, expect, it } from 'vitest';
import { resolveBestAutonomousMode } from '@/renderer/pages/cron/ScheduledTasksPage/resolveCronAgentConfig';

describe('resolveBestAutonomousMode', () => {
  it('prefers explicit yolo_id when configured', () => {
    expect(resolveBestAutonomousMode({ yolo_id: 'bypassPermissions', backend: 'claude' })).toBe('bypassPermissions');
  });

  it('selects session (Don\'t Ask) for Hermes when yolo_id is absent', () => {
    expect(
      resolveBestAutonomousMode({
        yolo_id: null,
        backend: 'hermes',
        available_modes: {
          current_mode_id: 'ask',
          available_modes: [
            { id: 'ask', name: 'Default' },
            { id: 'workspace_session', name: 'Accept Edits' },
            { id: 'session', name: "Don't Ask" },
          ],
        },
      })
    ).toBe('session');
  });

  it('falls back to accept-edits for Antigravity ACP when yolo is unavailable', () => {
    expect(
      resolveBestAutonomousMode({
        yolo_id: null,
        available_modes: {
          current_mode_id: 'accept-edits',
          available_modes: [
            { id: 'default', name: 'Default' },
            { id: 'accept-edits', name: 'Accept edits' },
            { id: 'plan', name: 'Plan' },
          ],
        },
      })
    ).toBe('accept-edits');
  });
});

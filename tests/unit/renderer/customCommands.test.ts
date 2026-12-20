import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CUSTOM_SLASH_COMMANDS,
  normalizeCommandSlug,
} from '@/renderer/utils/chat/customCommands';

describe('customCommands helpers', () => {
  it('normalizes slash command slugs cleanly', () => {
    expect(normalizeCommandSlug('/Balas Klien!')).toBe('balas-klien');
    expect(normalizeCommandSlug('  ///AUDIT_kode  ')).toBe('audit_kode');
    expect(normalizeCommandSlug('   ')).toBe('');
  });

  it('ships useful default Indonesian commands', () => {
    const names = DEFAULT_CUSTOM_SLASH_COMMANDS.map((c) => c.name);
    expect(names).toContain('bid');
    expect(names).toContain('balas-klien');
    expect(names).toContain('ringkas');
  });
});

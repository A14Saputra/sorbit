import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { jalankanRollback } from '../../../packages/web-host/src/rollback';

const execFileAsync = promisify(execFile);

describe('rollback service (/rollback-api/pulihkan)', () => {
  let tmpRoot: string;
  let snapshotDir: string;

  beforeEach(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sorbit-rollback-test-'));
    snapshotDir = path.join(tmpRoot, '_snapshots');
  });

  afterEach(async () => {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  it('restores exact oldText and saves a backup snapshot before writing', async () => {
    const targetFile = path.join(tmpRoot, 'notes.md');
    await fsp.writeFile(targetFile, 'isi baru hasil edit AI', 'utf8');

    const res = await jalankanRollback([{ path: targetFile, oldText: 'isi asli Bos' }], {
      allowedRoots: [tmpRoot],
      snapshotDir,
    });

    expect(res.ok).toBe(true);
    expect(res.dipulihkan).toEqual([await fsp.realpath(targetFile)]);
    expect(await fsp.readFile(targetFile, 'utf8')).toBe('isi asli Bos');

    const snaps = await fsp.readdir(snapshotDir);
    expect(snaps.length).toBe(1);
    expect(await fsp.readFile(path.join(snapshotDir, snaps[0]), 'utf8')).toBe('isi baru hasil edit AI');
  });

  it('deletes a newly created file when wasCreated=true and oldText is empty', async () => {
    const newFile = path.join(tmpRoot, 'generated.ts');
    await fsp.writeFile(newFile, 'export const x = 1;', 'utf8');

    const res = await jalankanRollback([{ path: newFile, oldText: '', wasCreated: true }], {
      allowedRoots: [tmpRoot],
      snapshotDir,
    });

    expect(res.ok).toBe(true);
    await expect(fsp.stat(newFile)).rejects.toThrow();
    const snaps = await fsp.readdir(snapshotDir);
    expect(snaps.length).toBe(1);
  });

  it('blocks paths outside allowedRoots and sensitive filenames like .env', async () => {
    const envFile = path.join(tmpRoot, '.env');
    await fsp.writeFile(envFile, 'SECRET=1', 'utf8');

    const res = await jalankanRollback(
      [
        { path: '/etc/passwd', oldText: 'nope' },
        { path: envFile, oldText: 'SECRET=0' },
      ],
      { allowedRoots: [tmpRoot], snapshotDir }
    );

    expect(res.ok).toBe(false);
    expect(res.dipulihkan).toHaveLength(0);
    expect(res.gagal).toHaveLength(2);
    expect(await fsp.readFile(envFile, 'utf8')).toBe('SECRET=1');
  });

  it('falls back to git checkout HEAD when oldText is omitted inside a git repo', async () => {
    const repoDir = path.join(tmpRoot, 'repo');
    await fsp.mkdir(repoDir, { recursive: true });
    await execFileAsync('git', ['init'], { cwd: repoDir });
    await execFileAsync('git', ['config', 'user.email', 'test@sorbit.local'], { cwd: repoDir });
    await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });

    const fileA = path.join(repoDir, 'app.ts');
    await fsp.writeFile(fileA, 'const v = 1;\n', 'utf8');
    await execFileAsync('git', ['add', 'app.ts'], { cwd: repoDir });
    await execFileAsync('git', ['commit', '-m', 'init'], { cwd: repoDir });

    // Edit by agent
    await fsp.writeFile(fileA, 'const v = 999;\n', 'utf8');

    const res = await jalankanRollback([{ path: fileA }], {
      allowedRoots: [tmpRoot],
      snapshotDir,
    });

    expect(res.ok).toBe(true);
    expect(await fsp.readFile(fileA, 'utf8')).toBe('const v = 1;\n');
  });
});

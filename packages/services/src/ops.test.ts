import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_BACKUP_RETENTION, pruneBackups } from './ops';
import type { ServiceEnv } from './types';

function tempEnv(backupDir: string): ServiceEnv {
  return { backupDir } as ServiceEnv;
}

function writeBackup(dir: string, date: Date, withAttachments = true) {
  const stamp = date.toISOString().replace(/[:.]/g, '-');
  const base = path.join(dir, `creatoros-${stamp}`);
  fs.writeFileSync(`${base}.dump`, 'dump');
  fs.writeFileSync(`${base}.dump.manifest.json`, '{}');
  if (withAttachments) fs.writeFileSync(`${base}-attachments.tar.gz`, 'att');
  return path.basename(`${base}.dump`);
}

describe('pruneBackups', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  const makeDir = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'creatoros-prune-'));
    dirs.push(d);
    return d;
  };

  it('returns empty arrays when the backup directory does not exist', async () => {
    const missing = path.join(os.tmpdir(), `creatoros-missing-${Date.now()}`);
    await expect(pruneBackups(tempEnv(missing))).resolves.toEqual({
      removed: [],
      attachmentsRemoved: [],
      kept: [],
    });
  });

  it('keeps 30 daily dumps, weekly/monthly older dumps, and only 7 daily attachment archives by default', async () => {
    const dir = makeDir();
    const now = new Date('2026-12-28T12:00:00Z');
    const created: string[] = [];
    for (let i = 0; i < 40; i++) {
      created.push(writeBackup(dir, new Date(now.getTime() - i * 86400_000)));
    }
    const res = await pruneBackups(tempEnv(dir), DEFAULT_BACKUP_RETENTION, now);

    // Newest 30 daily dumps are always kept, plus any older weekly/monthly picks within range.
    for (const name of created.slice(0, 30)) expect(res.kept).toContain(name);
    expect(res.removed.length).toBeGreaterThan(0);

    // Attachment tarballs exist only for the newest 7 backups.
    const remainingFiles = fs.readdirSync(dir);
    const remainingAttachments = remainingFiles
      .filter((f) => f.endsWith('-attachments.tar.gz'))
      .sort()
      .reverse();
    expect(remainingAttachments).toHaveLength(7);
    expect(remainingAttachments).toEqual(
      created.slice(0, 7).map((n) => n.replace(/\.dump$/, '-attachments.tar.gz')),
    );
    expect(res.attachmentsRemoved.length).toBe(res.kept.length - 7);
    // Removed dumps also have their manifests and attachment tarballs deleted.
    for (const name of res.removed) {
      expect(remainingFiles).not.toContain(name);
      expect(remainingFiles).not.toContain(`${name}.manifest.json`);
      expect(remainingFiles).not.toContain(name.replace(/\.dump$/, '-attachments.tar.gz'));
    }
  });

  it('preserves compatibility with callers passing only daily/weekly/monthly', async () => {
    const dir = makeDir();
    const now = new Date('2026-12-28T12:00:00Z');
    for (let i = 0; i < 5; i++) {
      writeBackup(dir, new Date(now.getTime() - i * 86400_000));
    }
    const res = await pruneBackups(tempEnv(dir), { daily: 3, weekly: 1, monthly: 1 }, now);
    expect(res.kept.length).toBeGreaterThanOrEqual(3);
    const remainingAttachments = fs.readdirSync(dir).filter((f) => f.endsWith('-attachments.tar.gz'));
    expect(remainingAttachments).toHaveLength(3);
  });

  it('supports overriding attachmentsDaily independently', async () => {
    const dir = makeDir();
    const now = new Date('2026-12-28T12:00:00Z');
    for (let i = 0; i < 6; i++) {
      writeBackup(dir, new Date(now.getTime() - i * 86400_000));
    }
    const res = await pruneBackups(
      tempEnv(dir),
      { daily: 6, weekly: 0, monthly: 0, attachmentsDaily: 2 },
      now,
    );
    expect(res.kept).toHaveLength(6);
    expect(res.removed).toHaveLength(0);
    expect(res.attachmentsRemoved).toHaveLength(4);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('-attachments.tar.gz'))).toHaveLength(2);
  });
});

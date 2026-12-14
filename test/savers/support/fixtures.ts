import * as fs from 'fs';
import * as path from 'path';

/** Repo root (specs chdir to a scratch folder, so never rely on process.cwd()). */
export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
export const FIXTURES_DIR = path.join(REPO_ROOT, 'docs', 'savers', 'contracts', 'fixtures');

/** A real contract fixture (written by svforb's contract specs, synced from the master). Never invent shapes. */
export function fixture<T = Record<string, object>>(rel: string): T {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, rel), 'utf8')) as T;
}

/** Deep copy, for specs that tweak a fixture (ids, times) without touching the cached file. */
export function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

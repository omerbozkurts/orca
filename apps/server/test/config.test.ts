import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { tempDir } from './helpers.ts';

let dir: ReturnType<typeof tempDir>;
let old: string;
beforeEach(() => {
  dir = tempDir();
  old = join(dir.path, 'Orke');
  mkdirSync(join(old, 'worktrees'), { recursive: true });
  for (const end of ['', '-wal', '-shm']) writeFileSync(join(old, `orke.db${end}`), `veri${end}`);
});
afterEach(() => { dir.remove(); });
const load = () => loadConfig({ LOCALAPPDATA: dir.path });

it('eski Orke verisi günlük dosyalarıyla birlikte Orca klasörüne taşınır', () => {
  const { dbPath } = load();
  expect(dbPath).toBe(join(dir.path, 'Orca', 'orca.db'));
  for (const end of ['', '-wal', '-shm']) expect(readFileSync(dbPath + end, 'utf8')).toBe(`veri${end}`);
  expect(existsSync(old)).toBe(false);
  expect(load().dbPath).toBe(dbPath);
});
it('süren işin çalışma kopyası varsa klasör yerinde kalır', () => {
  mkdirSync(join(old, 'worktrees', 'is'));
  expect(load().dbPath).toBe(join(old, 'orca.db'));
  expect(existsSync(join(old, 'worktrees', 'is'))).toBe(true);
});
it('Orca klasörü varsa eskisine dokunulmaz', () => {
  mkdirSync(join(dir.path, 'Orca'));
  expect(load().dbPath).toBe(join(dir.path, 'Orca', 'orca.db'));
  expect(existsSync(join(old, 'orke.db'))).toBe(true);
});

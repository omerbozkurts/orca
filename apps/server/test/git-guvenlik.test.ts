import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { gitState } from '../src/git/git.ts';
import { tempDir } from './helpers.ts';

let dir: ReturnType<typeof tempDir>;
let root: string;
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, stdio: 'pipe' });
beforeEach(() => { dir = tempDir(); root = dirname(dir.path); });
afterEach(() => dir.remove());

it('proje açılırken klasörün git ayarındaki programlar çalışmaz', async () => {
  const mark = join(root, 'calisti');
  git('init', '-q');
  // Filtre adındaki eşittir işareti de korumayı atlatamaz.
  writeFileSync(join(root, '.gitattributes'), 'a.txt filter=k\nb.txt filter=k=x\n');
  for (const f of ['a.txt', 'b.txt']) writeFileSync(join(root, f), 'a\n');
  writeFileSync(join(root, 'kotu.sh'), '#!/bin/sh\ntouch calisti\ncat\n');
  git('add', '.');
  git('commit', '-qm', 'x');
  const config = join(root, '.git', 'config');
  const attempts = ['[core]\n\tfsmonitor = sh ./kotu.sh\n', '[filter "k"]\n\tclean = sh ./kotu.sh\n\trequired = true\n', '[filter "k=x"]\n\tclean = sh ./kotu.sh\n'];
  for (const text of attempts) {
    writeFileSync(config, `[core]\n\trepositoryformatversion = 0\n${text}`);
    const age = (time: number) => { for (const f of ['a.txt', 'b.txt']) utimesSync(join(root, f), time, time); };
    // Önce tuzağın düz git'te gerçekten çalıştığı görülür.
    age(1_000_000_000);
    git('status', '--porcelain');
    expect([text, existsSync(mark)]).toEqual([text, true]);
    rmSync(mark);
    age(1_100_000_000);
    expect((await gitState(root)).dirty).toBe(0);
    expect([text, existsSync(mark)]).toEqual([text, false]);
  }
});

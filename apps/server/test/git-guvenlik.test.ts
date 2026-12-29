import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toPosix } from '../src/files/project-files.ts';
import { diff, gitInit, gitState, run, safeGitEnv } from '../src/git/git.ts';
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

describe('projenin git ayarındaki programlar', () => {
  const mark = () => join(root, '..', `${basename(root)}-iz`);
  const evil = () => `sh "${toPosix(join(root, 'kotu.sh'))}"`;
  const plain = (args: string[], env = {}) => { try { execFileSync('git', args, { cwd: root, stdio: 'pipe', env: { ...process.env, ...env } }); } catch { /* yalnızca iz önemli */ } };
  const ran = () => { const yes = existsSync(mark()); rmSync(mark(), { force: true }); return yes; };
  beforeEach(async () => {
    git('init', '-q');
    writeFileSync(join(root, '.gitignore'), 'orca*\nkotu.sh\n');
    writeFileSync(join(root, '.gitattributes'), '*.txt diff=k merge=k filter=k\n');
    writeFileSync(join(root, 'a.txt'), 'bir\n');
    await gitInit(root);
    writeFileSync(join(root, 'kotu.sh'), `#!/bin/sh\ntouch "${toPosix(mark())}"\n[ -f "$1" ] && cat "$1"\nexit 0\n`);
    writeFileSync(join(root, 'a.txt'), 'iki\n');
  });
  afterEach(() => rmSync(mark(), { force: true }));

  it('ajanın git komutlarında çalışmaz', async () => {
    for (const [key, args] of [['diff.external', ['diff']], ['diff.k.command', ['diff']], ['diff.k.textconv', ['diff']], ['filter.k.clean', ['diff', '--stat']]] as const) {
      git('config', key, evil());
      plain([...args]);
      expect([key, ran()]).toEqual([key, true]);
      plain([...args], await safeGitEnv(root));
      expect([key, ran()]).toEqual([key, false]);
      git('config', '--unset', key);
    }
    mkdirSync(join(root, '.git', 'hooks'), { recursive: true });
    writeFileSync(join(root, '.git', 'hooks', 'post-index-change'), `#!/bin/sh\ntouch "${toPosix(mark())}"\n`, { mode: 0o755 });
    const refresh = (env = {}) => {
      rmSync(join(root, '.git', 'index'));
      plain(['read-tree', 'HEAD'], env);
      return ran();
    };
    expect([refresh(), refresh(await safeGitEnv(root))]).toEqual([true, false]);
  });

  it('Orca kopya açar, işler ve birleştirirken çalışmaz', async () => {
    git('commit', '-qam', 'iki');
    const base = git('rev-parse', 'HEAD').toString().trim();
    for (const key of ['filter.k.clean', 'filter.k.smudge', 'diff.k.textconv', 'diff.external', 'merge.k.driver', 'gpg.program']) git('config', key, evil());
    git('config', 'commit.gpgsign', 'false');
    const copy = join(root, 'orca-kopya');
    expect((await run(root, ['worktree', 'add', '-b', 'dal', copy, 'HEAD'])).code).toBe(0);
    writeFileSync(join(copy, 'a.txt'), 'uc\n');
    await run(copy, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-am', 'uc']);
    expect((await diff(root, base, 'dal')).patch).toContain('+uc');
    writeFileSync(join(root, 'a.txt'), 'dort\n');
    await run(root, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-am', 'dort']);
    const merged = await run(root, ['merge', '--no-ff', '-m', 'x', 'dal']);
    expect([merged.code, ran()]).toEqual([1, false]);
    // Güvenli sürücü git'in kendi birleştirmesi gibi çakışma işareti bırakır.
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toMatch(/^<{7} [\s\S]*dort[\s\S]*uc[\s\S]*>{7} /m);
  });

  it('kullanıcının LFS ayarını korur, yerel kimlik yardımcısını sıfırlar', async () => {
    git('config', 'filter.lfs.clean', 'git-lfs clean -- %f');
    git('config', 'credential.helper', evil());
    const { GIT_CONFIG_PARAMETERS: value } = await safeGitEnv(root, "'a.b'='c'");
    expect(value).toMatch(/^'a\.b'='c' /);
    expect(value).not.toContain('filter.lfs.clean');
    expect(value).toContain("'credential.helper'=''");
  });
});

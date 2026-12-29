import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { judge } from '../src/security/policy.ts';

let base: string;
let root: string;
beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'orca izin '));
  root = join(base, 'kopya');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, '.git'));
  writeFileSync(join(base, 'gizli.txt'), '');
  symlinkSync(base, join(root, 'kacak'), 'junction');
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const file = (tool: string, path: string) => judge(root, tool, { file_path: path }).action;
const bash = (command: string) => judge(root, 'Bash', { command }).action;

describe('dosya araçları', () => {
  it('kopya içinde serbest, dışında kapalı', () => {
    expect(file('Write', join(root, 'src', 'yeni', 'a.ts'))).toBe('allow');
    expect(file('Read', 'src/a.ts')).toBe('allow');
    for (const p of ['../gizli.txt', join(base, 'gizli.txt'), 'C:\\Windows\\win.ini', 'kacak/gizli.txt', 'kacak/yeni.txt', '\\\\sunucu\\a', 'src/a.ts:gizli']) {
      expect([p, file('Write', p)]).toEqual([p, 'deny']);
    }
  });
  it('kimlik dosyaları, git içi ve araç ayarları kapalı', () => {
    for (const p of ['.env', 'src/.env.local', '.git/config', '.GIT/hooks/x', 'anahtar.pem', '.claude/settings.json', 'src/.claude/settings.json']) {
      expect([p, file('Edit', p)]).toEqual([p, 'deny']);
    }
    expect(file('Read', '.env.example')).toBe('allow');
    expect(file('Read', '.claude/skills/a/SKILL.md')).toBe('allow');
  });
});

describe('komutlar', () => {
  it('yalnızca okuyan komut serbest', () => {
    for (const c of ['git status', 'git diff --stat', 'ls src', 'cat src/a.ts', 'pwd && ls -la && git status --short | head -20']) expect([c, bash(c)]).toEqual([c, 'allow']);
  });
  it('tanınmayan veya birleşik komut sorulur', () => {
    for (const c of ['npm install', 'npm test', 'curl https://ornek.com', 'ls; npm test', 'ls & node x', 'ls | xargs node', 'ls |& node x', 'ls && node x.js', 'cat $(x)', 'cat /etc/hosts', 'git diff --output=x', 'ls\nnode x', 'ls\rnode x', 'Get-Location\rnode x.js', 'ls\u2028node x', 'cat a > b']) {
      expect([c, bash(c)]).toEqual([c, 'ask']);
    }
  });
  it('geçmişi, sistemi veya dışarıyı değiştiren komut kapalı', () => {
    for (const c of ['git push', 'git -C . push origin', 'ls && git commit -m x', 'rm -rf ../x', 'rm -rf ~', 'rm -rf C:/x', 'cat .env', 'type %USERPROFILE%\\.ssh\\id_rsa', 'setx A B']) {
      expect([c, bash(c)]).toEqual([c, 'deny']);
    }
    expect(judge(root, 'Bash', { command: 'npm test', run_in_background: true }).action).toBe('deny');
    for (const [tool, input] of [['Write', { file_path: 'a.ts' }], ['Bash', { command: 'npm test' }]] as const) {
      expect(judge(root, tool, input, 'read').action).toBe('deny');
    }
    expect(judge(root, 'Bash', { command: 'Get-Location\rnode x.js' }, 'read').action).toBe('deny');
    expect(judge(root, 'Bash', { command: 'git diff abc HEAD' }, 'read').action).toBe('allow');
    expect(judge(root, 'WebFetch', { url: 'x' }).action).toBe('deny');
  });
});

describe('PowerShell komutları', () => {
  it('okuyan komutlar serbest', () => {
    for (const c of ['Get-Content src\\a.ts', 'Get-Content -Raw "src/a b.ts"', 'Get-ChildItem -Recurse -Filter *.ts', 'Get-ChildItem src | Select-Object -First 5',
      'Select-String -Path src\\a.ts -Pattern "foo"', 'rg --files src', 'rg -n "foo" src']) expect([c, bash(c)]).toEqual([c, 'allow']);
  });
  it('dışarıyı, ortamı ve gizli dosyayı okuyabilecekler sorulur veya reddedilir', () => {
    for (const c of ['Get-Content env:PATH', 'cat env:PATH', 'ls env:', 'Get-Content a,\\\\sunucu\\b', 'cat a,C:/gizli', 'ls -Path:C:/Users', 'Get-Content \\Windows\\win.ini',
      'Get-Content ..\\gizli.txt', 'Get-Content .en*', 'Get-ChildItem -Force | Get-Content', 'Get-Content $env:PATH', 'Get-Content (whoami)', 'rg --pre calc x', 'rg -uuu x',
      'Get-Content .env', 'Get-ChildItem & calc', 'Set-Content a b', 'Get-Content a > b']) expect([c, bash(c)]).not.toEqual([c, 'allow']);
  });
});

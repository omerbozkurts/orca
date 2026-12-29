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

describe('gizli yollar', () => {
  it('tırnak, virgül, bitişik bayrak ve sondaki nokta gizli dosyayı saklayamaz', () => {
    for (const c of ['cat .e"n"v', 'cat ".e"nv', "cat .e'nv'", 'Get-Content a.txt,.env', 'rg x .e\\nv', 'rg KEY -g.env', 'rg KEY -ig.env.local', 'Get-Content .env.', 'cat anahtar.pem.']) {
      expect([c, bash(c), judge(root, 'Bash', { command: c }, 'read').action]).toEqual([c, 'deny', 'deny']);
    }
    expect([file('Read', '.env.'), file('Edit', '.git./config'), file('Write', '.claude./settings.json')]).toEqual(['deny', 'deny', 'deny']);
    expect(judge(root, 'Grep', { pattern: 'x', glob: '{a,.env}' }).action).toBe('deny');
  });
  it('tırnaklı bayrak program çalıştıramaz, dosya yazamaz', () => {
    for (const c of ['rg "--pre=node" x', 'rg --p"r"e=node x', "rg '--hidden' x", 'git diff "--output=x"', 'git log "--ext-diff"', 'git diff --no-index a .']) expect([c, bash(c)]).toEqual([c, 'ask']);
  });
  it('dosyaları adını yazmadan okuyan komut sorulur', () => {
    for (const c of ['ls | cat', 'Get-ChildItem -Force | cat', 'ls | Select-String KEY', 'ls -a | head -5 | cat', 'grep -r KEY .', 'grep -nR KEY src', 'grep "-r" KEY .', 'grep --recursive KEY .', 'grep -d recurse KEY .']) {
      expect([c, bash(c)]).toEqual([c, 'ask']);
    }
  });
  it('bağlantıyla dışarı çıkan ve git içini okuyan komut sorulur', () => {
    for (const c of ['cat kacak/gizli.txt', 'cat "kac"ak/gizli.txt', 'Get-Content kacak\\gizli.txt', 'rg x kacak', 'cat .git/config']) expect([c, bash(c)]).toEqual([c, 'ask']);
  });
  it('sıradan okuma serbest kalır', () => {
    for (const c of ['ls && cat src/a.ts', 'cat src/a.ts | head -20', 'grep -n "const x" src/a.ts', 'grep -in import src/a.ts', 'git diff HEAD -- src', 'git log --oneline -5', 'cat "src/a b.ts"', 'cat .env.example',
      'git status | grep src', 'Get-Content src\\a.ts | Select-String foo', 'rg -n "foo bar" src']) expect([c, bash(c)]).toEqual([c, 'allow']);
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

import { spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import type { Checks } from '@orca/shared';
import { subscriptionEnv } from '../connections/cli.ts';
import { killTree } from '../providers/process.ts';

export const CHECK_TIMEOUT = 10 * 60_000;
const MAX_OUTPUT = 4000;
const windows = process.platform === 'win32';

const SCRIPTS: [string, string[]][] = [
  ['Tip kontrolü', ['typecheck', 'type-check', 'check-types']], ['Lint', ['lint']], ['Testler', ['test']], ['Derleme', ['build']],
];

async function nodeChecks(root: string, files: string[]): Promise<Checks> {
  const none = { setup: '', commands: [] };
  let pkg: { scripts?: Record<string, string> } & Record<string, unknown>;
  try {
    pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as typeof pkg;
  } catch {
    return none;
  }
  const has = (...names: string[]) => names.some((n) => files.includes(n));
  const [tool, install] = has('pnpm-lock.yaml') ? ['pnpm', 'pnpm install --frozen-lockfile'] : has('yarn.lock') ? ['yarn', 'yarn install --frozen-lockfile']
    : has('bun.lock', 'bun.lockb') ? ['bun', 'bun install --frozen-lockfile'] : ['npm', has('package-lock.json') ? 'npm ci' : 'npm install'];
  // npm'in hazır "test" betiği her zaman hata verir.
  const usable = (name: string) => !!pkg.scripts?.[name] && !pkg.scripts[name].includes('no test specified');
  const commands = SCRIPTS.flatMap(([name, options]) => {
    const script = options.find(usable);
    return script ? [{ name, command: `${tool} run ${script}` }] : [];
  });
  const needsInstall = ['dependencies', 'devDependencies', 'workspaces'].some((k) => Object.keys(pkg[k] ?? {}).length > 0);
  return { setup: commands.length && needsInstall ? install! : '', commands };
}

/** Komutlar yalnızca bilinen adlardan kurulur, dosyalardaki metin komuta girmez. */
export async function detectChecks(root: string): Promise<Checks> {
  const files: string[] = await readdir(root).catch(() => []);
  const checks = await nodeChecks(root, files);
  const add = (name: string, command: string) => checks.commands.push({ name, command });
  if (files.includes('Cargo.toml')) { add('Rust derleme', 'cargo check'); add('Rust testleri', 'cargo test'); }
  if (files.includes('go.mod')) { add('Go denetimi', 'go vet ./...'); add('Go testleri', 'go test ./...'); }
  if (files.some((f) => /\.(sln|slnx|csproj)$/.test(f))) { add('.NET derleme', 'dotnet build'); add('.NET testleri', 'dotnet test'); }
  if (files.includes('pytest.ini') || files.includes('conftest.py')
    || (files.some((f) => ['pyproject.toml', 'requirements.txt'].includes(f)) && files.some((f) => ['test', 'tests'].includes(f)))) add('Python testleri', 'python -m pytest');
  return { ...checks, commands: checks.commands.slice(0, 10) };
}

export const hasTests = (checks: Checks) => checks.commands.some((c) => /test|spec/i.test(`${c.name} ${c.command}`));

/**
 * Orca `npm run` ile açıldıysa kendi araçları PATH'te bulunur. Projede kurulu olmayan
 * bir komut bunlar sayesinde çalışmış görünmesin diye ayıklanır.
 */
export function checkEnv(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(subscriptionEnv()).filter(([k]) => !/^(npm_|ORCA_|NODE_ENV$|INIT_CWD$|VITEST)/i.test(k)));
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[key] = (env[key] ?? '').split(delimiter).filter((p) => !/node_modules[\\/]\.bin[\\/]?$|node-gyp-bin/.test(p)).join(delimiter);
  return { ...env, CI: '1', NO_COLOR: '1', ORCA_NO_OPEN: '1' };
}

const SECRETS = /\b(sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[A-Z0-9]{16}|xox[abprs]-[\w-]{10,})/g;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

/** Kullanıcının onayladığı satırı kabukla çalıştırır. Sonuç çıkış kodudur, süre dolarsa null. */
export function runCheck(command: string, cwd: string, signal: AbortSignal, timeout = CHECK_TIMEOUT) {
  // Kabuğun kendi hata iletileri de UTF-8 gelsin.
  return runCommand([windows ? `chcp 65001>nul&${command}` : command], { cwd, env: checkEnv(), shell: true, signal, timeout, maxOutput: MAX_OUTPUT });
}

interface CommandOptions { cwd: string; env: NodeJS.ProcessEnv; shell?: boolean; signal: AbortSignal; timeout: number; maxOutput: number }

/** Komutu alt süreçleriyle birlikte yönetir, çıktının sonunu gizli değerleri örterek verir. */
export async function runCommand([file, ...args]: [string, ...string[]], { cwd, env, shell = false, signal, timeout, maxOutput }: CommandOptions) {
  signal.throwIfAborted();
  const started = Date.now();
  const child = spawn(file, args, { cwd, env, shell, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: !windows });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (text: string) => { output = (output + text).slice(-maxOutput * 4); });
  }
  let timedOut = false;
  let killing: Promise<void> | undefined;
  const kill = () => { killing ??= killTree(child); };
  const timer = setTimeout(() => { timedOut = true; kill(); }, timeout);
  signal.addEventListener('abort', kill, { once: true });
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
      // Arkada kalan bir süreç çıktıyı açık tutarsa sonuç yine de beklenmez.
      child.once('exit', (value) => setTimeout(() => resolve(value), 1000).unref());
    });
    await killing;
    signal.throwIfAborted();
    const text = output.replace(ANSI, '').replace(SECRETS, '***').trim().slice(-maxOutput);
    return {
      exitCode: timedOut ? null : code ?? 1, ms: Date.now() - started,
      output: timedOut ? `${text}\n${Math.round(timeout / 1000)} saniyede bitmedi, durduruldu.`.trim() : text,
    };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', kill);
    child.stdout.destroy();
    child.stderr.destroy();
  }
}

/** Klasörün o anki hâlinde tanımlı komutlar. Sonradan eklenen betiğin hatası önceden var sayılmaz. */
export async function definedCommands(root: string) {
  const text = await readFile(join(root, 'package.json'), 'utf8').catch(() => '{}');
  let scripts: Record<string, string> = {};
  try { scripts = (JSON.parse(text) as { scripts?: Record<string, string> }).scripts ?? {}; } catch { /* Bozuk package.json betik tanımlamaz. */ }
  const known = (await detectChecks(root)).commands.map((c) => c.command);
  return (command: string) => {
    const script = /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:-]+)/.exec(command)?.[1];
    return known.includes(command) || (!!script && !!scripts[script]);
  };
}

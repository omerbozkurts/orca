import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, matchesGlob, relative, resolve } from 'node:path';
import { toPosix } from '../../files/project-files.ts';
import { run as git, safeGitEnv } from '../../git/git.ts';
import { checkEnv, runCommand } from '../../quality/checks.ts';
import { isSecretPath } from '../../security/policy.ts';
import type { Tool } from './formats.ts';

const MAX_TEXT = 60_000;
const MAX_LINES = 2000;
const MAX_HITS = 200;
const MAX_FILE = 5 * 1024 * 1024;
const COMMAND_TIMEOUT = 5 * 60_000;

/** Modele geri bildirilecek, oturumu bitirmeyen hata. */
export class ToolError extends Error {}

const object = (properties: Record<string, object>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });
const text = (description: string) => ({ type: 'string', description });
const PATH = text('Çalışma klasörüne göre dosya yolu');

export const READ_TOOLS: Tool[] = [
  { name: 'Read', description: 'Dosyayı okur. Uzun dosyada offset ve limit ile parça parça oku.', schema: object({ file_path: PATH, offset: { type: 'integer', description: 'İlk satır, 1 tabanlı' }, limit: { type: 'integer', description: 'Satır sayısı' } }, ['file_path']) },
  { name: 'Glob', description: 'Ada göre dosya bulur. Örnek: **/*.ts', schema: object({ pattern: text('Glob kalıbı'), path: text('Aranacak klasör, boşsa hepsi') }, ['pattern']) },
  { name: 'Grep', description: 'Dosyaların içinde düzenli ifade arar, dosya:satır:metin verir.', schema: object({ pattern: text('POSIX genişletilmiş düzenli ifade'), path: text('Aranacak dosya veya klasör, boşsa hepsi'), glob: text('Dosya adı kalıbı. Örnek: *.ts') }, ['pattern']) },
  { name: 'Bash', description: 'Tek kabuk komutu çalıştırır. Dosya okumak ve aramak için diğer araçları kullan. Okuma dışındaki komutlar kullanıcıya sorulur.', schema: object({ command: text('Komut'), description: text('Komutun ne yaptığı, birkaç sözcük') }, ['command']) },
];
export const WRITE_TOOLS: Tool[] = [
  { name: 'Edit', description: 'Dosyadaki metni değiştirir. old_string dosyadakiyle birebir aynı ve tek olmalı.', schema: object({ file_path: PATH, old_string: text('Değişecek metin'), new_string: text('Yeni metin'), replace_all: { type: 'boolean', description: 'Bütün eşleşmeleri değiştir' } }, ['file_path', 'old_string', 'new_string']) },
  { name: 'Write', description: 'Yeni dosya yazar veya dosyanın tamamını değiştirir. Var olan dosyada Edit kullan.', schema: object({ file_path: PATH, content: text('Dosyanın tamamı') }, ['file_path', 'content']) },
];

function need(input: Record<string, unknown>, key: string) {
  const value = input[key];
  if (typeof value !== 'string') throw new ToolError(`${key} metin olmalı`);
  return value;
}
const cap = (value: string) => (value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}\n[kalanı kesildi]` : value);

async function load(path: string) {
  let data: Buffer;
  try {
    data = await readFile(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new ToolError(code === 'ENOENT' ? 'Dosya yok' : code === 'EISDIR' ? 'Bu bir klasör, Glob kullan' : 'Dosya okunamadı');
  }
  if (data.length > MAX_FILE) throw new ToolError('Dosya çok büyük');
  if (data.subarray(0, 8192).includes(0)) throw new ToolError('İkili dosya okunamaz');
  return data.toString('utf8');
}

let bash: Promise<string | null> | undefined;
/** Git ile gelen Bash. WSL'in `bash.exe`si başka bir dosya sisteminde çalıştığı için PATH'e bakılmaz. */
const findBash = () => bash ??= (async () => {
  if (process.platform !== 'win32') return ['/bin/bash', '/bin/sh'].find((p) => existsSync(p)) ?? null;
  const path = resolve((await git('.', ['--exec-path'])).out.trim(), '..', '..', '..', 'bin', 'bash.exe');
  return existsSync(path) ? path : null;
})().catch(() => null);

async function shell(command: string, cwd: string, signal: AbortSignal) {
  const env = Object.fromEntries(Object.entries(checkEnv()).filter(([k]) => !/API_?KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i.test(k)));
  const path = await findBash();
  const line: [string, ...string[]] = path ? [path, '-c', command] : ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', command];
  const r = await runCommand(line, { cwd, env: { ...env, ...await safeGitEnv(cwd) }, signal, timeout: COMMAND_TIMEOUT, maxOutput: 20_000 });
  return `${r.output || '(çıktı yok)'}\n[çıkış kodu: ${r.exitCode ?? 'süre doldu'}]`;
}

/** İzin denetiminden geçmiş çağrıyı yapar. */
export async function execute(cwd: string, name: string, input: Record<string, unknown>, signal: AbortSignal): Promise<string> {
  switch (name) {
    case 'Read': {
      const lines = (await load(resolve(cwd, need(input, 'file_path')))).split('\n');
      const start = Math.max(1, Number(input.offset) || 1);
      const count = Math.min(MAX_LINES, Math.max(1, Number(input.limit) || MAX_LINES));
      const part = lines.slice(start - 1, start - 1 + count).join('\n');
      const rest = lines.length - (start - 1 + count);
      return `${cap(part) || '(boş)'}${rest > 0 ? `\n[${rest} satır daha var, offset=${start + count} ile devam et]` : ''}`;
    }
    case 'Write': {
      const path = resolve(cwd, need(input, 'file_path'));
      const content = need(input, 'content');
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
      return 'Yazıldı.';
    }
    case 'Edit': {
      const path = resolve(cwd, need(input, 'file_path'));
      const file = await load(path);
      const crlf = file.includes('\r\n');
      const fit = (s: string) => (crlf ? s.replace(/\r?\n/g, '\r\n') : s);
      const from = fit(need(input, 'old_string'));
      const to = fit(need(input, 'new_string'));
      if (!from) throw new ToolError('old_string boş olamaz');
      const count = file.split(from).length - 1;
      if (!count) throw new ToolError('old_string dosyada bulunamadı. Dosyayı yeniden oku ve metni birebir yaz.');
      if (count > 1 && input.replace_all !== true) throw new ToolError(`old_string ${count} yerde geçiyor. Daha uzun yaz veya replace_all kullan.`);
      await writeFile(path, file.split(from).join(to));
      return `${count} yer değişti.`;
    }
    case 'Glob': {
      const pattern = toPosix(need(input, 'pattern')).replace(/^\.\//, '');
      const base = typeof input.path === 'string' ? toPosix(relative(cwd, resolve(cwd, input.path))) : '';
      const r = await git(cwd, ['ls-files', '-coz', '--exclude-standard']);
      if (r.code !== 0) throw new ToolError('Dosyalar listelenemedi');
      const files = r.out.split('\0').filter((f) => f && !isSecretPath(f) && (!base || f.startsWith(`${base}/`)))
        .filter((f) => matchesGlob(base ? f.slice(base.length + 1) : f, pattern.includes('/') ? pattern : `**/${pattern}`) || f === pattern);
      const shown = [...new Set(files)].slice(0, MAX_HITS);
      return shown.length ? shown.join('\n') + (files.length > MAX_HITS ? '\n[fazlası var, kalıbı daralt]' : '') : 'Eşleşen dosya yok.';
    }
    case 'Grep': {
      const base = typeof input.path === 'string' ? toPosix(relative(cwd, resolve(cwd, input.path))) : '';
      const glob = typeof input.glob === 'string' ? toPosix(input.glob) : '';
      const spec = glob ? `:(glob)${[base, glob.includes('/') ? glob : `**/${glob}`].filter(Boolean).join('/')}` : base ? `:(literal)${base}` : '.';
      const r = await git(cwd, ['grep', '--untracked', '-nzIE', '--max-count=50', '-e', need(input, 'pattern'), '--', spec]);
      if (r.code > 1) throw new ToolError(`Arama yapılamadı: ${r.err.trim().slice(0, 200)}`);
      const hits = r.out.split('\n').map((l) => l.split('\0')).filter((p) => p.length === 3 && !isSecretPath(p[0]!)).map(([file, line, value]) => `${file}:${line}:${value!.slice(0, 300)}`);
      return hits.length ? cap(hits.slice(0, MAX_HITS).join('\n')) + (hits.length > MAX_HITS ? '\n[fazlası var, aramayı daralt]' : '') : 'Eşleşme yok.';
    }
    case 'Bash': return shell(need(input, 'command').trim(), cwd, signal);
    default: throw new ToolError(`${name} diye bir araç yok`);
  }
}

/** Projenin kural dosyaları. Kullanıcı bağlam sekmesinden kapatabilir. */
export async function projectRules(cwd: string, off: string[]) {
  const names = ['CLAUDE.md', 'AGENTS.md'].filter((n) => !off.includes(n));
  const files = await Promise.all(names.map(async (name) => ({ name, text: (await readFile(join(cwd, name), 'utf8').catch(() => '')).slice(0, 32_000) })));
  return files.filter((f) => f.text.trim());
}

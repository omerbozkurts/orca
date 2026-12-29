import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { ChildProcess } from 'node:child_process';
import { tx } from '@orca/shared';
import { AppError } from '../../errors.ts';
import { killTree, spawnTree } from '../process.ts';

const TIMEOUT = 30_000;

/** npm'in `.cmd` sarmalayıcısı kabuksuz başlatılamaz, bu yüzden JS giriş noktası bulunur (mimari bölüm 15). */
export function findCodex(): [string, string[]] {
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const exe = join(dir, process.platform === 'win32' ? 'codex.exe' : 'codex');
    if (existsSync(exe)) return [exe, []];
    const script = join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (existsSync(script)) return [process.execPath, [script]];
  }
  throw new AppError(409, tx('Codex bu bilgisayarda bulunamadı. Codex ve OpenAI bağlantıları için Codex CLI kurulu olmalı.', 'Codex was not found on this computer. Codex and OpenAI connections need the Codex CLI installed.'));
}

export interface ServerMessage { id?: number | string; method: string; params: Record<string, unknown> }
interface Wire { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string } }

/** Codex'in stdio üzerinden konuştuğu JSON-RPC sunucusu. */
export class AppServer {
  readonly #child: ChildProcess;
  readonly #waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  readonly #queue: ServerMessage[] = [];
  #wake: () => void = () => {};
  #closed: Error | null = null;
  #id = 0;

  constructor(options: { command?: [string, string[]] | undefined; config?: string[]; cwd: string; env: NodeJS.ProcessEnv }) {
    const [file, args] = options.command ?? findCodex();
    this.#child = spawnTree(file, [...args, 'app-server', ...(options.config ?? []).flatMap((c) => ['-c', c])], options.cwd, options.env);
    this.#child.on('error', () => this.#end(tx('Codex başlatılamadı', 'Could not start Codex')));
    this.#child.on('exit', () => this.#end(tx('Codex beklenmedik biçimde kapandı', 'Codex closed unexpectedly')));
    this.#child.stdin!.on('error', () => undefined);
    createInterface({ input: this.#child.stdout! }).on('line', (line) => {
      try {
        this.#receive(JSON.parse(line) as Wire);
      } catch { /* JSON olmayan satır günlük çıktısıdır */ }
    });
  }

  async initialize() {
    await this.call('initialize', { clientInfo: { name: 'orca', title: 'Orca', version: '0.1.0' }, capabilities: null });
    this.#send({ method: 'initialized' });
  }

  call<T>(method: string, params: object): Promise<T> {
    if (this.#closed) return Promise.reject(this.#closed);
    return new Promise<T>((resolve, reject) => {
      const id = ++this.#id;
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new AppError(502, tx('Codex zamanında yanıt vermedi', 'Codex did not respond in time')));
      }, TIMEOUT);
      this.#waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.#send({ id, method, params });
    });
  }

  respond(id: number | string, result: object) {
    this.#send({ id, result });
  }
  refuse(id: number | string) {
    this.#send({ id, error: { code: -32601, message: 'Orca bu isteği desteklemiyor' } });
  }

  /** Bildirimler ve onay istekleri. Sunucu kapanırsa hata fırlatır. */
  async *messages(): AsyncGenerator<ServerMessage> {
    for (;;) {
      const next = this.#queue.shift();
      if (next) yield next;
      else if (this.#closed) throw this.#closed;
      else await new Promise<void>((resolve) => { this.#wake = resolve; });
    }
  }

  async close() {
    this.#end(tx('Codex kapatıldı', 'Codex was closed'));
    this.#child.stdin?.end();
    await killTree(this.#child);
  }

  #send(message: object) {
    this.#child.stdin!.write(`${JSON.stringify(message)}\n`);
  }

  #receive(m: Wire) {
    if (m.method) {
      this.#queue.push({ method: m.method, params: m.params ?? {}, ...(m.id !== undefined && { id: m.id }) });
      this.#wake();
      return;
    }
    const w = this.#waiting.get(m.id as number);
    if (!w) return;
    this.#waiting.delete(m.id as number);
    clearTimeout(w.timer);
    if (m.error) w.reject(new AppError(502, `Codex: ${m.error.message.slice(0, 400)}`));
    else w.resolve(m.result);
  }

  #end(reason: string) {
    if (this.#closed) return;
    this.#closed = new AppError(502, reason);
    for (const w of this.#waiting.values()) {
      clearTimeout(w.timer);
      w.reject(this.#closed);
    }
    this.#waiting.clear();
    this.#wake();
  }
}

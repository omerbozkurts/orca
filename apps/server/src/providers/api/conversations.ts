import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Message } from './formats.ts';

const MAX_AGE = 30 * 24 * 3600_000;
const REF = /^[0-9a-f-]{36}$/;

/** API modelleri konuşmayı saklamaz. Yarıda kalan iş sürebilsin diye konuşma diske yazılır. */
export class Conversations {
  readonly #dir: string;
  #ready: Promise<void> | undefined;
  constructor(dir: string) {
    this.#dir = dir;
  }

  async load(ref: string | undefined): Promise<{ ref: string; messages: Message[] }> {
    await (this.#ready ??= this.#prepare());
    if (ref && REF.test(ref)) {
      const text = await readFile(this.#path(ref), 'utf8').catch(() => null);
      if (text) return { ref, messages: repair(JSON.parse(text) as Message[]) };
    }
    return { ref: randomUUID(), messages: [] };
  }

  async save(ref: string, messages: Message[]) {
    // Yazarken kapanırsa eski kayıt bozulmasın.
    const temp = `${this.#path(ref)}.yeni`;
    await writeFile(temp, JSON.stringify(messages));
    await rename(temp, this.#path(ref));
  }

  #path(ref: string) {
    return join(this.#dir, `${ref}.json`);
  }

  async #prepare() {
    await mkdir(this.#dir, { recursive: true });
    for (const name of await readdir(this.#dir)) {
      if (!REF.test(name.slice(0, 36))) continue;
      const path = join(this.#dir, name);
      const info = await stat(path).catch(() => null);
      if (info && Date.now() - info.mtimeMs > MAX_AGE) await rm(path, { force: true }).catch(() => undefined);
    }
  }
}

/** Yanıtsız kalan araç çağrısı olan konuşmayı sağlayıcılar kabul etmez. */
function repair(messages: Message[]): Message[] {
  const last = messages.at(-1);
  if (last?.role !== 'assistant' || !last.calls.length) return messages;
  return [...messages, { role: 'tool', results: last.calls.map((c) => ({ id: c.id, name: c.name, output: 'Oturum kesildi. İşlem yapılmamış olabilir, dosyanın durumuna bak.', error: true })) }];
}

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { type LaunchState, tx } from '@orca/shared';
import type { Repository } from '../db/repository.ts';
import { conflict } from '../errors.ts';
import { killTree } from '../providers/process.ts';
import { checkEnv, cleanOutput } from '../quality/checks.ts';
import { findAddress } from './address.ts';
import { detectLaunch } from './detect.ts';

const MAX_OUTPUT = 20_000;
const windows = process.platform === 'win32';
const GUARD = fileURLToPath(new URL('guard.ts', import.meta.url));

interface Entry {
  running: boolean;
  url: string | null;
  exitCode: number | null;
  output: string;
  /** Başlatma sürerken istenen durdurma. */
  stopped: boolean;
  kill?: () => Promise<void>;
}

function launchEnv() {
  const { CI: _, ...env } = checkEnv();
  // Python çıktıyı biriktirirse adres görünmez. Sayfayı kullanıcı Orca'dan açar.
  return { ...env, BROWSER: 'none', PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' };
}

/** Klasördeki sayfayı yalnızca bu bilgisayara yayınlar. */
async function servePage(root: string) {
  const app = Fastify({ forceCloseConnections: true });
  let host = '';
  app.addHook('onRequest', async (req, reply) => {
    if (req.headers.host !== host) return reply.code(403).send(tx('Geçersiz Host', 'Invalid Host'));
  });
  await app.register(fastifyStatic, { root, dotfiles: 'deny' });
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  host = new URL(url).host;
  return { url, close: () => app.close() };
}

/** Projeleri kullanıcının onayladığı komutla çalıştırır. Proje başına bir süreç vardır, Orca kapanınca durur. */
export class Launcher {
  readonly #entries = new Map<string, Entry>();
  private readonly repo: Repository;
  constructor(repo: Repository) { this.repo = repo; }

  async state(projectId: string): Promise<LaunchState> {
    const { command, setup, page } = await detectLaunch(this.repo.project(projectId)!.path);
    const entry = this.#entries.get(projectId);
    return {
      running: entry?.running ?? false, saved: this.repo.launch(projectId), detected: command, page: !command && !!page, setup,
      url: entry?.running ? entry.url : null, exitCode: entry?.exitCode ?? null, output: cleanOutput(entry?.output ?? '', MAX_OUTPUT),
    };
  }

  /** Verilen komut onaylanmış sayılır ve kaydedilir. */
  async start(projectId: string, command: string) {
    if (this.#entries.get(projectId)?.running) throw conflict(tx('Proje zaten çalışıyor', 'The project is already running'));
    const entry: Entry = { running: true, url: null, exitCode: null, output: '', stopped: false };
    const before = this.#entries.get(projectId);
    this.#entries.set(projectId, entry);
    try {
      const { path } = this.repo.project(projectId)!;
      const { setup, page } = await detectLaunch(path);
      if (!command && !page) throw conflict(tx('Projeyi başlatacak komutu yaz', 'Enter the command that starts the project'));
      this.repo.setLaunch(projectId, command || null);
      if (entry.stopped) entry.running = false;
      else if (command) this.#spawn(entry, setup ? `${setup} && ${command}` : command, path);
      else {
        const server = await servePage(page!);
        entry.kill = server.close;
        entry.url = server.url;
        if (entry.stopped) await this.#end(entry);
      }
    } catch (error) {
      entry.running = false;
      if (before) this.#entries.set(projectId, before);
      else this.#entries.delete(projectId);
      throw error;
    }
  }

  #spawn(entry: Entry, command: string, cwd: string) {
    entry.output = `> ${command}\n`;
    // Ayrı başlatılmazsa Windows, Orca ölünce bekçiyi de projeyi kapatamadan öldürür.
    const child = spawn(process.execPath, [GUARD, windows ? `chcp 65001>nul&${command}` : command], {
      cwd, env: launchEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: true,
    });
    entry.kill = () => killTree(child);
    child.stdin.on('error', () => {});
    let rank = 0;
    for (const stream of [child.stdout, child.stderr]) {
      let rest = '';
      stream.setEncoding('utf8').on('data', (text: string) => {
        entry.output = (entry.output + text).slice(-MAX_OUTPUT * 2);
        // Adres iki parçaya bölünmüş gelebilir, yalnızca biten satırlara bakılır.
        const lines = rest + text;
        const cut = lines.lastIndexOf('\n') + 1;
        rest = lines.slice(cut).slice(-2000);
        const found = findAddress(cleanOutput(lines.slice(0, cut), lines.length));
        if (found && found.rank > rank) ({ url: entry.url, rank } = found);
      });
    }
    const over = (code: number | null) => {
      if (!entry.running) return;
      entry.running = false;
      if (!entry.stopped) entry.exitCode = code ?? 1;
      child.stdout.destroy();
      child.stderr.destroy();
    };
    child.once('error', (error) => { entry.output += error.message; over(1); });
    child.once('close', over);
    // Arkada kalan bir süreç çıktıyı açık tutabilir.
    child.once('exit', (code) => setTimeout(() => over(code), 1000).unref());
  }

  async #end(entry: Entry) {
    entry.stopped = true;
    // Başlatma sürüyorsa `start` bayrağı görüp kendisi kapatır.
    if (!entry.kill) return;
    await entry.kill();
    entry.running = false;
  }

  async stop(projectId: string) {
    const entry = this.#entries.get(projectId);
    if (entry?.running) await this.#end(entry);
  }

  async stopAll() {
    await Promise.all([...this.#entries.keys()].map((id) => this.stop(id)));
  }
}

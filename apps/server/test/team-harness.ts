import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach } from 'vitest';
import type { AgentRunOptions } from '../src/engine/agent-run-service.ts';
import type { PlanTask } from '../src/engine/decisions.ts';
import { gitInit } from '../src/git/git.ts';
import { agentId, seedTeam } from '../src/org/demo.ts';
import type { AgentAdapter, AgentEvent, SessionRequest } from '../src/providers/types.ts';
import { PORT, start, tempDir, until, viewOf, type App } from './helpers.ts';

export const P = 'gercek';
export const at = (key: string) => agentId(P, key);
export const nameOf = (id: string) => id.split(':')[1]!;
export const task = (id: string, agent: string, extra: Partial<PlanTask> = {}): PlanTask => ({
  id, agentId: at(agent), dependsOn: [], title: `${agent} işi`, goal: `${agent} hedefi`, context: '', acceptanceCriteria: ['olmalı'], fileScope: [], complexity: 2, ...extra,
});
export const plan = (tasks: PlanTask[], extra: object = {}) => ({ summary: 'Plan özeti', questions: [], newAgents: [], tasks, ...extra });
export const accept = { verdict: 'accept', feedback: '', criteria: [] };
export const ok = (summary: string) => ({ status: 'completed', summary, openIssues: [] });

type Handler = (req: SessionRequest) => Promise<unknown> | unknown;
export let app: App;
export let dir: ReturnType<typeof tempDir>;
export let root: string;
export let requests: SessionRequest[];
/** `setup()` her testten önce hepsini yeniler. Anahtar: "amaç:ajan" veya yalnızca "amaç". */
export let on: Record<string, Handler>;
export let running: number;
export let peak: number;

export const adapter: AgentAdapter = {
  web: true,
  async *run(req): AsyncGenerator<AgentEvent> {
    requests.push(req);
    yield { type: 'session', ref: `${req.purpose}-${requests.length}` };
    running++;
    peak = Math.max(peak, running);
    try {
      const handler = on[`${req.purpose}:${nameOf(req.agentId)}`] ?? on[req.purpose];
      const data = await handler?.(req);
      yield { type: 'usage', inputTokens: 10, outputTokens: 1 };
      yield { type: 'done', text: 'bitti', data };
    } finally {
      running--;
    }
  },
};
export const write = (req: SessionRequest, path: string, content: string) => {
  mkdirSync(dirname(join(req.cwd, path)), { recursive: true });
  writeFileSync(join(req.cwd, path), content);
};
/** Oturum açmış arayüz gibi istek gönderir. */
export async function call(method: 'GET' | 'PUT', url: string, payload?: object) {
  const headers = { host: `127.0.0.1:${PORT}`, origin: `http://127.0.0.1:${PORT}` };
  const session = await app.inject({ method: 'POST', url: '/api/session', headers });
  return app.inject({ method, url, headers: { ...headers, cookie: String(session.headers['set-cookie']).split(';')[0]! }, ...(payload && { payload }) });
}
export const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
export const read = (path: string) => readFileSync(join(root, path), 'utf8');
export const view = () => viewOf(app, P);
export const pending = (kind: string, ms?: number) => until(() => view().approvals.find((a) => a.kind === kind), ms);
export const answer = async (kind: string, decision: 'approved' | 'rejected' = 'approved') =>
  app.orca.agentRuns.resolveApproval((await pending(kind)).approvalId, decision);
export const create = () => app.orca.agentRuns.create(P, 'Yeni sayfa ekle', undefined, false);
export const status = (agent: string) => Object.values(view().tasks).filter((t) => nameOf(t.agentId) === agent).map((t) => t.status);
export const count = (purpose: string, agent?: string) => requests.filter((r) => r.purpose === purpose && (!agent || nameOf(r.agentId) === agent)).length;
export const untilAborted = (req: SessionRequest) => new Promise((_, reject) => { req.signal.addEventListener('abort', () => reject(new Error('durdu'))); });

export const boot = async (silenceMs?: number, modelsOf?: AgentRunOptions['modelsOf']) => { app = await start(dir.path, 10_000, adapter, { codex: adapter, openai: adapter, compatible: adapter }, silenceMs, modelsOf); };
export function setup(seed: (repo: App['orca']['repo'], projectId: string) => void = seedTeam) {
  beforeEach(async () => {
  dir = tempDir();
  root = join(dirname(dir.path), 'Mağaza ğü');
  mkdirSync(root);
  root = realpathSync.native(root);
  writeFileSync(join(root, 'menu.txt'), 'ana\n');
  await gitInit(root);
  requests = [];
  running = peak = 0;
  on = {
    'plan:orkestrator': () => plan([task('a', 'tasarim-y'), task('b', 'yazilim-y', { dependsOn: ['a'] })]),
    'plan:tasarim-y': () => ({ summary: 't', tasks: [task('x', 'uiux')] }),
    'plan:yazilim-y': () => ({ summary: 'y', tasks: [task('x', 'backend', { fileScope: ['server/**'] }), task('y', 'frontend', { fileScope: ['web/**'] })] }),
    'work:uiux': (r) => { write(r, 'tasarim.md', 'mavi\n'); return ok('Tasarım hazır'); },
    'work:backend': (r) => { write(r, 'server/api.txt', 'api\n'); return ok('API hazır'); },
    'work:frontend': (r) => { write(r, 'web/sayfa.txt', readFileSync(join(r.cwd, 'tasarim.md'), 'utf8')); return ok('Sayfa hazır'); },
    review: () => accept,
    quality: () => ({ findings: [] }),
  };
  await boot();
  app.orca.repo.insertProject({ id: P, name: 'Mağaza', path: root, sample: false });
  seed(app.orca.repo, P);
});
afterEach(async () => {
  await app.close();
  dir.remove();
});
}

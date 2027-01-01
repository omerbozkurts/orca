import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gitInit, gitState } from '../src/git/git.ts';
import { agentId, seedTeam } from '../src/org/demo.ts';
import type { AgentAdapter, AgentEvent, SessionRequest } from '../src/providers/types.ts';
import { start, tempDir, until, viewOf, type App } from './helpers.ts';

const P = 'gercek';
const worker = agentId(P, 'frontend');
type Script = (req: SessionRequest) => AsyncGenerator<AgentEvent>;

let app: App;
let dir: ReturnType<typeof tempDir>;
let root: string;
let script: Script;
let requests: SessionRequest[];
const adapter: AgentAdapter = { run: (req) => {
  // Kalite incelemesi bu testlerin konusu değil, hep temiz döner.
  if (req.purpose === 'quality') return (async function* () { yield { type: 'done', text: '', data: { findings: [] } }; })();
  requests.push(req);
  return script(req);
} };

const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const view = () => viewOf(app, P);
const pending = (kind: string) => until(() => view().approvals.find((a) => a.kind === kind));
const status = (s: string) => until(() => view().run?.status === s);
const create = (allowDirty = false) => app.orca.agentRuns.create(P, 'Başlığı değiştir', worker, allowDirty);

async function* write(req: SessionRequest, path: string, content: string): AsyncGenerator<AgentEvent> {
  const call = { name: 'Write', input: { file_path: join(req.cwd, path) } };
  yield { type: 'tool', ...call };
  if (!(await req.authorize(call.name, call.input)).allow) return;
  writeFileSync(join(req.cwd, path), content);
  yield { type: 'tool_done', ...call };
}
const done = (text: string): AgentEvent => ({ type: 'done', text });
const forever = (signal: AbortSignal) => new Promise<never>((_, reject) => { signal.addEventListener('abort', () => reject(new Error('durdu'))); });

beforeEach(async () => {
  dir = tempDir();
  root = join(dirname(dir.path), 'Mağaza ğü');
  mkdirSync(root);
  root = realpathSync.native(root);
  writeFileSync(join(root, 'baslik.txt'), 'eski\n');
  await gitInit(root);
  requests = [];
  script = async function* (req) {
    yield { type: 'session', ref: 'oturum-1' };
    yield* write(req, 'baslik.txt', 'yeni\n');
    yield { type: 'usage', inputTokens: 100, outputTokens: 20 };
    yield { type: 'context', windowTokens: 200_000, messageTokens: 900, items: [{ kind: 'system', name: 'Sistem talimatı', tokens: 3000 }, { kind: 'skill', name: 'rapor', tokens: 50 }] };
    yield done('Başlık değişti.');
  };
  app = await start(dir.path, 10_000, adapter);
  app.orca.repo.insertProject({ id: P, name: 'Mağaza', path: root, sample: false });
  seedTeam(app.orca.repo, P);
});
afterEach(async () => {
  await app.close();
  dir.remove();
});

describe('gerçek ajan', () => {
  it('ayrı kopyada çalışır, proje onaydan sonra değişir', async () => {
    // Projenin kancası Orca'nın commit'inde çalışmamalı.
    writeFileSync(join(root, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho x > kanca.txt\nexit 1\n');
    chmodSync(join(root, '.git', 'hooks', 'pre-commit'), 0o755);
    const id = await create();
    const approval = await pending('final');
    expect(read('baslik.txt')).toBe('eski\n');
    expect(git('status', '--porcelain')).toBe('');
    expect(requests[0]!.cwd.startsWith(root)).toBe(false);
    const d = await app.orca.agentRuns.diff(id);
    expect(d.files).toEqual([{ path: 'baslik.txt', added: 1, removed: 1 }]);
    expect(d.patch).toContain('+yeni');
    expect(view()).toMatchObject({ aiFiles: { 'baslik.txt': worker }, usage: { [worker]: { input: 100, output: 20 } } });
    expect(view().contexts[worker]?.items.map((i) => i.name)).toEqual(['Sistem talimatı', 'rapor']);

    await app.orca.agentRuns.resolveApproval(approval.approvalId, 'approved');
    expect(read('baslik.txt')).toBe('yeni\n');
    expect(view().run?.status).toBe('completed');
    expect(existsSync(requests[0]!.cwd)).toBe(false);
    expect(git('branch', '--list', 'orca/*')).toBe('');
    expect(existsSync(join(root, 'kanca.txt'))).toBe(false);
  });

  it('commit edilmemiş değişiklikte ve git olmadan başlamaz', async () => {
    writeFileSync(join(root, 'baslik.txt'), 'taslak\n');
    await expect(create()).rejects.toThrow('commit edilmemiş');
    const id = await create(true);
    const approval = await pending('final');
    await expect(app.orca.agentRuns.resolveApproval(approval.approvalId, 'approved')).rejects.toThrow('Commit edilmemiş');
    expect(read('baslik.txt')).toBe('taslak\n');
    expect(view().run?.status).toBe('awaiting_final_approval');
    await app.orca.agentRuns.cancel(id);
    const plain = join(dirname(dir.path), 'gitsiz');
    mkdirSync(plain);
    expect(await gitState(plain)).toEqual({ repo: false, hidden: false, branch: null, dirty: 0 });
  });

  it('git istenmeyen projede çalışır, projeye git eklemez', async () => {
    const plain = join(dirname(root), 'gitsiz ğü');
    mkdirSync(plain);
    const at = (path: string) => join(plain, path);
    writeFileSync(at('baslik.txt'), 'eski\r\n');
    writeFileSync(at('.env'), 'GIZLI=1\n');
    app.orca.repo.insertProject({ id: 'gitsiz', name: 'Gitsiz', path: plain, sample: false });
    seedTeam(app.orca.repo, 'gitsiz');
    const runs = () => app.orca.agentRuns;
    const begin = () => runs().create('gitsiz', 'Başlık', agentId('gitsiz', 'frontend'), false);
    const final = () => until(() => viewOf(app, 'gitsiz').approvals.find((a) => a.kind === 'final'));
    await expect(begin()).rejects.toThrow('git deposu');
    await runs().setupGit('gitsiz', 'orca');
    expect(await gitState(plain)).toEqual({ repo: true, hidden: true, branch: 'main', dirty: 0 });

    // Kullanıcının kaydetmediği hali de ajana gider, gizli dosya gitmez.
    writeFileSync(at('not.txt'), 'taslak\r\n');
    const first = await begin();
    const approval = await final();
    expect(readFileSync(join(requests[0]!.cwd, 'not.txt'), 'utf8')).toBe('taslak\r\n');
    expect(existsSync(join(requests[0]!.cwd, '.env'))).toBe(false);
    expect((await runs().diff(first)).files.map((f) => f.path)).toEqual(['baslik.txt']);
    await expect(runs().setupGit('gitsiz', 'project')).rejects.toThrow('süren bir iş');
    writeFileSync(at('not.txt'), 'taslak 2\r\n');
    await runs().resolveApproval(approval.approvalId, 'approved');
    expect(readFileSync(at('baslik.txt'), 'utf8')).toBe('yeni\n');
    expect(readFileSync(at('not.txt'), 'utf8')).toBe('taslak 2\r\n');
    expect(readdirSync(plain).sort()).toEqual(['.env', 'baslik.txt', 'not.txt']);

    // Yeniden açılışta bağ korunur, çakışmada dosya ezilmez.
    await app.close();
    app = await start(dir.path, 10_000, adapter);
    script = async function* (req) { yield* write(req, 'baslik.txt', 'ajan\n'); yield done('Bitti'); };
    const second = await begin();
    const clash = await final();
    writeFileSync(at('baslik.txt'), 'kullanıcı\n');
    await expect(runs().resolveApproval(clash.approvalId, 'approved')).rejects.toThrow('çakışma');
    expect(readFileSync(at('baslik.txt'), 'utf8')).toBe('kullanıcı\n');
    await runs().cancel(second);
    expect(viewOf(app, 'gitsiz').messages.at(-1)?.content).toContain('takip');

    await runs().setupGit('gitsiz', 'project');
    expect(await gitState(plain)).toMatchObject({ repo: true, hidden: false, dirty: 0 });
    expect(existsSync(at('.git'))).toBe(true);
  });

  it('commit’siz depoda da git’siz çalışılır, projenin deposuna dokunulmaz', async () => {
    const empty = join(dirname(root), 'bos depo');
    mkdirSync(empty);
    execFileSync('git', ['init'], { cwd: empty });
    writeFileSync(join(empty, 'a.txt'), 'a\n');
    app.orca.repo.insertProject({ id: 'bos', name: 'Boş', path: empty, sample: false });
    seedTeam(app.orca.repo, 'bos');
    await app.orca.agentRuns.setupGit('bos', 'orca');
    await app.orca.agentRuns.create('bos', 'Başlık', agentId('bos', 'frontend'), false);
    const approval = await until(() => viewOf(app, 'bos').approvals.find((a) => a.kind === 'final'));
    await app.orca.agentRuns.resolveApproval(approval.approvalId, 'approved');
    expect(readFileSync(join(empty, 'baslik.txt'), 'utf8')).toBe('yeni\n');
    expect(execFileSync('git', ['for-each-ref'], { cwd: empty, encoding: 'utf8' })).toBe('');
  });

  it('çakışmada projeye dokunmaz', async () => {
    await create();
    const approval = await pending('final');
    writeFileSync(join(root, 'baslik.txt'), 'kullanıcı\n');
    git('-c', 'user.name=a', '-c', 'user.email=a@b', 'commit', '-am', 'araya giren');
    await expect(app.orca.agentRuns.resolveApproval(approval.approvalId, 'approved')).rejects.toThrow('çakışma');
    expect(read('baslik.txt')).toBe('kullanıcı\n');
    expect(git('status', '--porcelain')).toBe('');
  });

  it('komut için izin ister, "bu iş boyunca" yalnızca aynı komutu kapsar', async () => {
    const answers: boolean[] = [];
    script = async function* (req) {
      for (const command of ['npm test', 'npm test', 'npm install x', 'git push']) answers.push((await req.authorize('Bash', { command })).allow);
      yield done('Bitti');
    };
    await create();
    const first = await pending('permission');
    expect(first.title).toBe('npm test');
    expect(Object.values(view().tasks)[0]?.status).toBe('waiting_approval');
    await app.orca.agentRuns.resolveApproval(first.approvalId, 'approved_run');
    const second = await until(() => view().approvals.find((a) => a.title === 'npm install x'));
    await app.orca.agentRuns.resolveApproval(second.approvalId, 'rejected');
    await status('completed');
    expect(answers).toEqual([true, true, false, false]);
  });

  it('iptal ajanı durdurur ve yarım işi dalda bırakır', async () => {
    let stopped = false;
    script = async function* (req) {
      yield* write(req, 'yarim.txt', 'yarım\n');
      try { await forever(req.signal); } finally { stopped = true; }
    };
    const id = await create();
    await until(() => view().aiFiles['yarim.txt']);
    await app.orca.agentRuns.cancel(id);
    expect(stopped).toBe(true);
    expect(view().run?.status).toBe('cancelled');
    expect(existsSync(join(root, 'yarim.txt'))).toBe(false);
    expect(git('show', `orca/${id.slice(0, 8)}/run:yarim.txt`)).toBe('yarım');
    expect(existsSync(requests[0]!.cwd)).toBe(false);
  });

  it('düzeltme mesajı aynı oturumu sürdürür', async () => {
    const id = await create();
    await pending('final');
    script = async function* (req) { yield* write(req, 'baslik.txt', 'daha yeni\n'); yield done('Düzelttim'); };
    app.orca.agentRuns.message(id, 'Biraz daha');
    await until(() => view().messages.some((m) => m.content === 'Düzelttim'));
    expect(requests[1]).toMatchObject({ prompt: 'Biraz daha', resumeRef: 'oturum-1' });
    const approval = await pending('final');
    await app.orca.agentRuns.resolveApproval(approval.approvalId, 'approved');
    expect(read('baslik.txt')).toBe('daha yeni\n');
  });

  it('hata işi duraklatır; sunucu kapanınca iş korunur ve sürdürülür', async () => {
    script = async function* () { yield { type: 'session', ref: 'oturum-2' }; throw new Error('gizli ayrıntı'); };
    const id = await create();
    await status('paused');
    expect(view().messages.at(-1)?.content).toContain('beklenmeyen hata');
    script = async function* (req) { yield* write(req, 'baslik.txt', 'x\n'); await forever(req.signal); };
    await app.orca.agentRuns.resume(id);
    await until(() => view().aiFiles['baslik.txt']);
    await app.close();
    app = await start(dir.path, 10_000, adapter);
    expect(view().run?.status).toBe('paused');
    script = async function* () { yield done('Tamam'); };
    await app.orca.agentRuns.resume(id);
    await pending('final');
    expect(requests.at(-1)).toMatchObject({ resumeRef: 'oturum-2' });
    expect(requests.at(-1)!.prompt).toContain('Başlığı değiştir');
  });

  it('bağlantısı olmayan ajanı ve yöneticiyi reddeder', async () => {
    await expect(app.orca.agentRuns.create(P, 'x', agentId(P, 'yazilim-y'), false)).rejects.toThrow('uzmanı seç');
    app.orca.org.setModel(worker, { connectionId: 'codex', model: 'gpt' });
    await expect(create()).rejects.toThrow('bağlantı seçilmemiş');
    expect(git('worktree', 'list').split('\n')).toHaveLength(1);
  });
});

import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyEvent, emptyRunView } from '@orca/shared';
import { expect, it } from 'vitest';
import { until } from './helpers.ts';
import { P, accept, answer, app, at, boot, call, count, create, git, nameOf, ok, on, peak, pending, plan, read, requests, setup, task, untilAborted, view, write } from './team-harness.ts';

setup();

it('sessiz oturum uyarır, izin beklerken uyarmaz', async () => {
  await app.close();
  await boot(60);
  on['plan:orkestrator'] = () => plan([task('a', 'backend')]);
  on['work:backend'] = async (r) => {
    await r.authorize('Bash', { command: 'npm install yok' });
    expect(view().silent).toEqual({});
    return untilAborted(r);
  };
  const id = await create();
  await answer('plan');
  const { approvalId } = await pending('permission');
  await new Promise((r) => setTimeout(r, 200));
  expect(app.orca.repo.events(P, 0).some((e) => e.type === 'session.silent')).toBe(false);
  await app.orca.agentRuns.resolveApproval(approvalId, 'rejected');
  await until(() => view().silent[at('backend')]);
  await app.orca.agentRuns.pause(id);
  expect(view().silent).toEqual({});
});

it('hazırlık komutu görev kopyasında bir kez çalışır, ürettikleri teslime girmez', async () => {
  writeFileSync(join(app.orca.repo.project(P)!.path, 'hazirla.mjs'), `import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('node_modules', { recursive: true }); appendFileSync('node_modules/kez.txt', 'x'); writeFileSync('menu.txt', 'bozuldu');`);
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'hazırlık');
  app.orca.agentRuns.saveChecks(P, { setup: 'node hazirla.mjs', prepareTasks: true, commands: [] });
  on['plan:orkestrator'] = () => plan([task('a', 'backend')]);
  const seen: boolean[] = [];
  on['work:backend'] = (r) => { seen.push(existsSync(join(r.cwd, 'node_modules/kez.txt'))); write(r, 'a.txt', 'a'); return ok('a'); };
  on.review = () => (count('review') === 1 ? { verdict: 'revise', feedback: 'Bir daha', criteria: [] } : accept);
  const id = await create();
  await answer('plan');
  await pending('final');
  expect(seen).toEqual([true, true]);
  expect((await app.orca.agentRuns.diff(id)).files.map((f) => f.path)).toEqual(['a.txt']);
  await answer('final');
  expect(read('menu.txt')).toBe('ana\n');
});

it('eşzamanlılık sınırı ayardan gelir', async () => {
  expect((await call('GET', '/api/settings')).json()).toEqual({ maxSessions: 4, maxPerProvider: 3, autoSwitch: true, language: 'tr' });
  expect((await call('PUT', '/api/settings', { maxSessions: 0, maxPerProvider: 3 })).statusCode).toBe(400);
  expect((await call('PUT', '/api/settings', { maxSessions: 1, maxPerProvider: 1 })).statusCode).toBe(204);
  await create();
  await answer('plan');
  await answer('final');
  expect(peak).toBe(1);
});

it('geçmiş işi özetler, arşivlenen ajanıyla birlikte aynı duruma oynatır', async () => {
  const id = await create();
  await answer('plan');
  await answer('final');
  await until(() => view().run?.status === 'completed');
  const before = view();
  app.orca.repo.archiveAgent(at('uiux'));
  const [summary] = (await call('GET', `/api/projects/${P}/runs`)).json() as { id: string }[];
  expect(summary).toMatchObject({ id, status: 'completed', simulated: false, tasks: { total: 6, done: 6, failed: 0 }, tokens: requests.length * 11 });
  const history = (await call('GET', `/api/runs/${id}/history`)).json() as { events: Parameters<typeof applyEvent>[1][]; agents: { id: string }[] };
  const replay = history.events.reduce(applyEvent, emptyRunView());
  expect([replay.tasks, replay.handoffs, replay.messages]).toEqual([before.tasks, before.handoffs, before.messages]);
  expect(history.agents.map((a) => nameOf(a.id))).toEqual(expect.arrayContaining(['orkestrator', 'uiux', 'tasarim-y']));
  expect((await call('GET', '/api/runs/yok/history')).statusCode).toBe(404);
});

it('üç biten işten sonra planda token aralığı gösterilir', async () => {
  on['plan:orkestrator'] = () => plan([task('a', 'backend')]);
  on['work:backend'] = (r) => { write(r, 'a.txt', String(requests.length)); return ok('a'); };
  for (let i = 0; i < 4; i++) {
    await create();
    const { plan: preview } = await pending('plan');
    expect(preview!.estimate?.runs).toBe(i < 3 ? undefined : 3);
    await answer('plan');
    await answer('final');
    await until(() => view().run?.status === 'completed');
  }
});

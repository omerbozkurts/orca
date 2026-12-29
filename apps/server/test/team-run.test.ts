import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasCycle, planProblem, scopesOverlap } from '../src/engine/decisions.ts';
import { until } from './helpers.ts';
import {
  P, answer, app, at, count, create, dir, git, nameOf, ok, on, pending, plan, read, requests, root, peak, setup, task, view, write,
} from './team-harness.ts';

setup();

describe('ekip işi', () => {
  it('iki departman ve üç uzman: bağımlılık, paralel çalışma, inceleme, birleştirme ve aktarma', async () => {
    let together = 0;
    const meet = async () => { together++; await until(() => together === 2); };
    const { 'work:backend': backend, 'work:frontend': frontend } = on;
    on['work:backend'] = async (r) => { await meet(); return backend!(r); };
    on['work:frontend'] = async (r) => { await meet(); return frontend!(r); };

    await create();
    const approval = await pending('plan');
    expect(view().run?.status).toBe('awaiting_plan_approval');
    expect(approval.detail).toContain('2. Yazılım Yöneticisi: yazilim-y işi (1 bitince)');
    expect(count('work')).toBe(0);
    await answer('plan');
    await pending('final');

    expect(peak).toBeGreaterThanOrEqual(2);
    expect(requests.map((r) => r.purpose).filter((p) => p === 'review')).toHaveLength(3);
    // Tasarım bitip iş dalına girmeden yazılım başlamaz, frontend tasarımı kendi kopyasında bulur.
    const order = requests.map((r) => `${r.purpose}:${nameOf(r.agentId)}`);
    expect(order.indexOf('plan:yazilim-y')).toBeGreaterThan(order.indexOf('review:tasarim-y'));
    expect(requests.filter((r) => r.purpose !== 'work').every((r) => r.access === 'read')).toBe(true);
    expect(git('status', '--porcelain')).toBe('');
    expect(existsSync(join(root, 'web'))).toBe(false);
    const kinds = view().handoffs.filter((h) => h.title !== 'Kalite denetimi').map((h) => h.kind);
    expect(kinds.filter((k) => k === 'assign')).toHaveLength(5);
    expect(kinds.filter((k) => k === 'deliver')).toHaveLength(5);

    await answer('final');
    expect([read('tasarim.md'), read('server/api.txt'), read('web/sayfa.txt')]).toEqual(['mavi\n', 'api\n', 'mavi\n']);
    expect(Object.values(view().tasks).every((t) => t.status === 'done')).toBe(true);
    expect(git('branch', '--list', 'orca/*')).toBe('');
    expect(git('worktree', 'list').split('\n')).toHaveLength(1);
    expect(readdirSync(join(dirname(dir.path), 'worktrees'))).toEqual([]);
  });

  it('gerçek çakışmayı yönetici çözer, işaret bırakırsa yeniden denenir', async () => {
    on['plan:orkestrator'] = () => plan([task('b', 'yazilim-y')]);
    on['work:backend'] = (r) => { write(r, 'menu.txt', 'ana\nbackend\n'); return ok('b'); };
    on['work:frontend'] = (r) => { write(r, 'menu.txt', 'ana\nfrontend\n'); return ok('f'); };
    const seen: string[] = [];
    on.merge = (r) => {
      seen.push(readFileSync(join(r.cwd, 'menu.txt'), 'utf8'));
      if (seen.length === 2) write(r, 'menu.txt', 'ana\nbackend\nfrontend\n');
    };
    await create();
    await answer('plan');
    await pending('final');
    expect(seen).toHaveLength(2);
    expect(seen[0]).toContain('<<<<<<<');
    expect(requests.find((r) => r.purpose === 'merge')).toMatchObject({ agentId: at('yazilim-y'), access: 'write' });
    await answer('final');
    expect(read('menu.txt')).toBe('ana\nbackend\nfrontend\n');
  });

  it('geçersiz karar bir kez geri gönderilir, yine geçersizse iş durur', async () => {
    on['plan:orkestrator'] = () => (count('plan') === 1 ? plan([task('a', 'yok')]) : plan([task('a', 'backend')]));
    const id = await create();
    await pending('plan');
    expect(requests[1]!.prompt).toContain('Bu ajana görev verilemez');
    await app.orca.agentRuns.cancel(id);
    on['plan:orkestrator'] = () => ({ bozuk: true });
    await create();
    await until(() => view().run?.status === 'paused');
    expect(view().messages.at(-1)?.content).toContain('geçerli bir karar üretemedi');
  });

  it('yalnızca soru sorulduysa yanıt verip biter', async () => {
    on['plan:orkestrator'] = () => ({ ...plan([]), summary: 'Projede tek dosya var.' });
    await create();
    await until(() => view().run?.status === 'completed');
    expect(view().messages.at(-1)?.content).toBe('Projede tek dosya var.');
  });
});

describe('plan denetimi', () => {
  const team = () => app.orca.repo.agents(P);
  it('döngüyü, bilinmeyen ajanı ve sınırı yakalar', () => {
    const a = task('a', 'backend', { dependsOn: ['b'] });
    const b = task('b', 'frontend', { dependsOn: ['a'] });
    expect(hasCycle([a, b])).toBe(true);
    expect(planProblem({ tasks: [a, b] }, team(), [], 50)).toContain('döngü');
    expect(planProblem({ tasks: [task('a', 'yok')] }, team(), [], 50)).toContain('verilemez');
    expect(planProblem({ tasks: [task('a', 'backend'), task('b', 'uiux')] }, team(), [], 1)).toContain('En çok 1');
    const managers = team().filter((x) => x.kind === 'manager');
    expect(planProblem({ tasks: [task('a', 'backend'), task('b', 'frontend')] }, team(), managers, 50)).toContain('Yazılım Yöneticisi ekibinden');
    expect(planProblem({ tasks: [task('a', 'backend'), task('b', 'uiux')] }, team(), managers, 50)).toBeNull();
    expect(planProblem({ tasks: [task('a', 'backend')] }, team(), [], 50)).toBeNull();
  });
  it('dosya kapsamı çakışmasını bulur', () => {
    expect(scopesOverlap(['src/api/**'], ['src/api/users.ts'])).toBe(true);
    expect(scopesOverlap(['src/api/**'], ['src/web/**'])).toBe(false);
    expect(scopesOverlap([], ['src/**'])).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { chainSprints, sprintProblem } from '../src/engine/decisions.ts';
import { roles } from '../src/org/roles.ts';
import { answer, app, at, call, count, create, nameOf, ok, on, P, pending, plan, requests, setup, status, task, view, write } from './team-harness.ts';
import { until } from './helpers.ts';

setup();
const org = () => app.orca.org;
const finish = () => answer('final');
const titled = (title: string) => Object.values(view().tasks).find((t) => t.title === title)!;

describe('Kanban', () => {
  it('sınır dolunca yeni görev başlamaz, sınır yükselince hemen başlar', async () => {
    org().updateProject(P, { method: 'kanban', wipLimit: 1 });
    on['plan:orkestrator'] = () => plan([task('a', 'uiux', { title: 'Bir' }), task('b', 'yazilim-y', { title: 'İki' })]);
    let release = () => {};
    on['work:uiux'] = async (r) => { await new Promise<void>((done) => { release = done; }); write(r, 'tasarim.md', 'mavi\n'); return ok('t'); };
    await create();
    await answer('plan');
    await until(() => count('work', 'uiux') === 1);
    expect(requests[0]!.systemPrompt).toContain('Aynı anda en çok 1 görev');
    expect(status('yazilim-y')).toEqual(['ready']);

    expect((await call('PUT', '/api/settings', { maxSessions: 4, maxPerProvider: 4 })).statusCode).toBeLessThan(300);
    expect(status('yazilim-y')).toEqual(['ready']);
    org().updateProject(P, { wipLimit: 2 });
    app.orca.agentRuns.refresh(P);
    await until(() => count('plan', 'yazilim-y') === 1);
    release();
  });

  it('bir görevlik sınırda da bölünen iş kilitlenmeden biter', async () => {
    org().updateProject(P, { method: 'kanban', wipLimit: 1 });
    const seen: number[] = [];
    const spy = on['work:backend']!;
    on['work:backend'] = (r) => {
      seen.push(Object.values(view().tasks).filter((t) => t.parentId && ['running', 'reviewing', 'revision'].includes(t.status)).length);
      return spy(r);
    };
    await create();
    await answer('plan');
    await finish();
    await until(() => view().run?.status === 'completed');
    expect(seen).toEqual([1]);
  });
});

describe('Scrum', () => {
  it('sonraki sprint öncekinin bütün görevlerini bekler ve geçiş sohbete yazılır', async () => {
    org().updateProject(P, { method: 'scrum' });
    on['plan:orkestrator'] = () => plan([
      task('a', 'uiux', { title: 'Taslak', sprint: 1 }), task('b', 'yazilim-y', { title: 'Sayfa', sprint: 3 }),
    ]);
    await create();
    expect((await pending('plan')).plan!.tasks.map((t) => t.sprint)).toEqual([1, 3]);
    await answer('plan');
    await finish();
    await until(() => view().run?.status === 'completed');
    // Atlanan numara kapanır, alt görevler üst görevin sprintini alır.
    expect(titled('Sayfa')).toMatchObject({ sprint: 2, dependsOn: [titled('Taslak').id] });
    expect(titled('backend işi').sprint).toBe(2);
    expect(view().messages.filter((m) => m.content.startsWith('Sprint 1 bitti'))).toHaveLength(1);
  });

  it('numarasız veya ileriki sprinte bağlı görevi reddeder', () => {
    expect(sprintProblem([task('a', 'uiux')])).toContain('sprint numarası');
    expect(sprintProblem([task('a', 'uiux', { sprint: 1, dependsOn: ['b'] }), task('b', 'backend', { sprint: 2 })])).toContain('sprint 2 görevine bağlı');
    expect(chainSprints([task('a', 'uiux', { sprint: 2 }), task('b', 'test', { sprint: 2 }), task('c', 'backend', { sprint: 5, dependsOn: ['a'] })]).map((t) => [t.sprint, t.dependsOn]))
      .toEqual([[1, []], [1, []], [2, ['a', 'b']]]);
  });
});

it('serbest projede sprint yok sayılır, görevlerin takvimi yayılır', async () => {
  on['plan:orkestrator'] = () => plan([task('a', 'uiux', { title: 'Taslak', sprint: 1 }), task('b', 'yazilim-y', { title: 'Sayfa', sprint: 2, dependsOn: ['a'] })]);
  await create();
  await answer('plan');
  await until(() => titled('Sayfa')?.plannedStart);
  const first = titled('Taslak');
  expect(first.sprint).toBeUndefined();
  // Geçmiş yokken karmaşıklık puanı başına dört dakika.
  expect(Date.parse(first.plannedEnd!) - Date.parse(first.plannedStart!)).toBe(8 * 60_000);
  expect(Date.parse(titled('Sayfa').plannedStart!)).toBeGreaterThanOrEqual(Date.parse(first.plannedEnd!) - 1000);
  expect(view().scheduleSamples).toBe(0);
  await finish();
  await until(() => view().run?.status === 'completed');
  expect(app.orca.repo.msPerPoint()).toHaveLength(3);
});

it('proje yöneticisi farklı alanlardan uzmanları yönetir, kendi departmanı açılır', async () => {
  const boss = org().createAgent({ projectId: P, roleId: 'proje-y', managerId: at('orkestrator') });
  expect(app.orca.repo.departments(P).find((d) => d.id === boss.departmentId)?.name).toBe('Ürün ve Proje');
  const dev = org().createAgent({ projectId: P, roleId: 'fullstack', managerId: boss.id });
  on['plan:orkestrator'] = () => plan([{ ...task('a', 'x', { title: 'İş' }), agentId: boss.id }]);
  on[`plan:${nameOf(boss.id)}`] = () => ({ summary: 's', tasks: [{ ...task('x', 'x'), agentId: dev.id }] });
  on[`work:${nameOf(dev.id)}`] = (r) => { write(r, 'a.txt', 'a\n'); return ok('a'); };
  await create();
  await answer('plan');
  await finish();
  await until(() => view().run?.status === 'completed');
  expect(requests.find((r) => r.agentId === boss.id)!.systemPrompt).toContain('Kapsamı, sırayı ve riski');
});

it('hazır rollerin kimliği ve adı benzersizdir', () => {
  expect(new Set(roles.map((r) => r.id)).size).toBe(roles.length);
  expect(new Set(roles.map((r) => r.name.toLocaleLowerCase('tr'))).size).toBe(roles.length);
});

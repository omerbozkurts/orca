import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RunPlan, planProblem } from '../src/engine/decisions.ts';
import { hire, seedOrchestrator } from '../src/org/demo.ts';
import { roles } from '../src/org/roles.ts';
import { judge } from '../src/security/policy.ts';
import { until } from './helpers.ts';
import { accept, answer, app, at, count, create, nameOf, ok, on, P, pending, plan, read, requests, root, setup, task, view, write } from './team-harness.ts';

setup(seedOrchestrator);
const give = (id: string, agentId: string, extra = {}) => ({ ...task(id, 'x', extra), agentId });
const join_ = (id: string, roleId: string, managerId: string, level?: 'senior' | 'mid' | 'junior') => ({ id, roleId, managerId, reason: 'gerekli', ...(level && { level }) });
const boss = () => at('orkestrator');
const team = () => app.orca.repo.agents(P);
const roleOf = (id: string) => team().find((a) => a.id === id)!.roleId;
const names = () => team().map((a) => a.name).sort();

const discovery = () => plan([give('r', 'ar'), give('m', 'mi', { dependsOn: ['r'] })], { stage: 'discovery', newAgents: [join_('ar', 'arastirmaci', boss()), join_('mi', 'mimar', boss())] });
const work = () => {
  on.work = (r) => {
    const role = roleOf(r.agentId);
    if (role === 'arastirmaci') write(r, 'docs/arastirma.md', 'kaynaklar\n');
    else if (role === 'mimar') write(r, 'docs/mimari.md', existsSync(join(r.cwd, 'docs/arastirma.md')) ? 'PWA\n' : 'araştırma yok\n');
    else write(r, `src/${nameOf(r.agentId)}-${requests.length}.txt`, 'kod\n');
    return ok(`${role} bitti`);
  };
};

describe('keşif', () => {
  it('orkestratör önce araştırma ve mimari ekibini kurar, sonuçlarla yapım planını verir', async () => {
    work();
    on['plan:orkestrator'] = (r) => {
      if (!r.prompt.includes('Keşif aşaması bitti')) return discovery();
      expect(r.prompt).toContain('mimar bitti');
      expect(existsSync(join(r.cwd, 'docs/mimari.md'))).toBe(true);
      expect(r.systemPrompt).not.toContain('ZORUNLU');
      return plan([give('a', 'y')], { stage: 'build', newAgents: [join_('f', 'frontend', 'y'), join_('y', 'yazilim-y', boss()), join_('i', 'inceleyici', boss())] });
    };
    on.plan = (r) => ({ summary: 'y', tasks: [give('x', team().find((a) => a.managerId === r.agentId)!.id)] });
    expect(names()).toEqual(['Orkestratör']);
    await create();
    // Boş projeyi motor saptar, keşif kararını yalnızca modele bırakmaz.
    await until(() => requests.some((r) => r.systemPrompt?.includes('stage discovery ZORUNLU')));
    expect((await pending('plan')).plan).toMatchObject({ stage: 'discovery', newAgents: [{ name: 'Araştırmacı' }, { name: 'Sistem Mimarı' }] });
    expect(names()).toEqual(['Orkestratör']);
    await answer('plan');
    const second = await until(() => view().approvals.find((a) => a.plan?.stage === 'build'));
    expect(names()).toEqual(['Araştırmacı', 'Orkestratör', 'Sistem Mimarı']);
    // Yönetici, altındaki uzmandan sonra yazılsa da önce çizilir.
    expect(second.plan!.newAgents.map((a) => [a.id, a.managerId])).toEqual([['y', boss()], ['i', boss()], ['f', 'y']]);
    await answer('plan');
    await answer('final');
    await until(() => view().run?.status === 'completed');
    expect(read('docs/mimari.md')).toBe('PWA\n');
    const [manager, dev] = ['yazilim-y', 'frontend'].map((r) => team().find((a) => a.roleId === r)!);
    expect(dev!.managerId).toBe(manager!.id);
    expect(app.orca.repo.departments(P).map((d) => d.name)).toEqual(['Yazılım']);
    expect(dev!.departmentId).toBe(manager!.departmentId);
    const web = (role: string) => requests.filter((r) => r.purpose === 'work' && roleOf(r.agentId) === role).map((r) => !!r.web);
    expect([web('arastirmaci'), web('mimar'), web('frontend')]).toEqual([[true], [true], [false]]);
  });

  it('ikinci keşif planı geri çevrilir, yalnızca belge istenen iş yapım görevi olmadan biter', async () => {
    work();
    on['plan:orkestrator'] = (r) => (!r.prompt.includes('Keşif') && !r.prompt.includes('stage build') ? discovery() : r.prompt.includes('Keşif aşaması') ? { ...discovery(), newAgents: [], tasks: [give('r', team()[1]!.id)] } : plan([], { stage: 'build' }));
    await create();
    await answer('plan');
    await answer('final');
    await until(() => view().run?.status === 'completed');
    expect(count('plan', 'orkestrator')).toBe(3);
    expect(read('docs/arastirma.md')).toBe('kaynaklar\n');
    expect(existsSync(join(root, 'src'))).toBe(false);
  });
});

it('senior işi böler, zor parçayı kendi yapar, mid de kendi juniorlarına dağıtır', async () => {
  work();
  const role = roles.find((r) => r.id === 'frontend')!;
  const { repo } = app.orca;
  const senior = hire(repo, P, role, boss(), 'senior');
  const mid = hire(repo, P, role, senior.id, 'mid');
  const juniors = [1, 2].map(() => hire(repo, P, role, mid.id, 'junior'));
  hire(repo, P, roles.find((r) => r.id === 'inceleyici')!, boss());
  expect([senior, mid, ...juniors].map((a) => [a.name, a.model])).toEqual([
    ['Senior Frontend', 'claude-opus-5-6'], ['Mid Frontend', 'claude-sonnet-5-6'], ['Junior Frontend', 'claude-haiku-5-5'], ['Junior Frontend 2', 'claude-haiku-5-5']]);
  on['plan:orkestrator'] = () => plan([give('a', senior.id, { complexity: 5 })]);
  on.plan = (r) => (r.agentId === senior.id
    ? { summary: 's', tasks: [give('o', senior.id, { complexity: 4, fileScope: ['a/**'] }), give('k', mid.id, { dependsOn: ['o'] })] }
    : { summary: 'm', tasks: juniors.map((j, i) => give(`j${i}`, j.id, { complexity: 1, fileScope: [`${i}/**`] })) });
  on.review = () => accept;
  await create();
  await answer('plan');
  await answer('final');
  await until(() => view().run?.status === 'completed');
  const by = (purpose: string) => requests.filter((r) => r.purpose === purpose).map((r) => r.agentId);
  expect(by('work').sort()).toEqual([senior.id, ...juniors.map((j) => j.id)].sort());
  // Kendi parçasını kimse kendisi incelemez, juniorları mid inceler.
  expect(by('review')).toEqual([mid.id, mid.id]);
  expect(requests.find((r) => r.purpose === 'work' && r.agentId === juniors[0]!.id)!.model).toBe('claude-haiku-5-5');
});

it('plan kuralları: zincir, kıdem sırası, derinlik ve inceleyici', () => {
  const managers = team();
  const problem = (tasks: ReturnType<typeof give>[], newAgents: ReturnType<typeof join_>[]) => planProblem(RunPlan.parse(plan(tasks, { newAgents })), [], managers, 20);
  const pyramid = [join_('s', 'frontend', boss(), 'senior'), join_('m', 'frontend', 's', 'mid'), join_('j', 'frontend', 'm', 'junior')];
  expect(problem([give('a', 's', { complexity: 5 })], pyramid)).toBeNull();
  expect(problem([give('a', 'j', { complexity: 4 })], pyramid)).toContain('fazla zor');
  expect(problem([give('a', 'm')], [join_('m', 'frontend', boss(), 'mid'), join_('s', 'frontend', 'm', 'senior')])).toContain('düşük kıdemli');
  expect(problem([give('a', 'y')], [join_('y', 'yazilim-y', boss())])).toContain('uzman yok');
  expect(problem([give('a', 'x')], [join_('x', 'backend', 'y'), join_('y', 'yazilim-y', 'x')])).toContain('ulaşmıyor');
  expect(problem([give('a', 'z')], [join_('x', 'backend', boss()), join_('z', 'frontend', 'x')])).toContain('altına ajan bağlanamaz');
  expect(problem([give('a', 'o')], [join_('o', 'orkestrator', boss())])).toContain('Böyle bir rol yok');
});

it('kıdem elle değişince ad ve model de değişir, kilitli model korunur', () => {
  const { org, repo } = app.orca;
  const add = (o: object) => org.createAgent({ projectId: P, roleId: 'backend', managerId: boss(), ...o });
  const senior = add({ level: 'senior' });
  const under = add({ managerId: senior.id });
  expect(under).toMatchObject({ level: 'mid', name: 'Mid Backend', model: 'claude-sonnet-5-6' });
  expect(() => add({ managerId: senior.id, level: 'senior' })).toThrow('daha düşük');
  expect(() => add({ managerId: senior.id, roleId: 'yazilim-y' })).toThrow('yönetici bağlanamaz');
  expect(() => { org.updateAgent(senior.id, { level: 'junior' }); }).toThrow();
  org.updateAgent(under.id, { level: 'junior' });
  expect(repo.agent(under.id)).toMatchObject({ level: 'junior', tier: 'fast', name: 'Junior Backend', model: 'claude-haiku-5-5' });
  org.setModel(under.id, { connectionId: 'claude', model: 'claude-opus-5-6' });
  org.updateAgent(under.id, { level: 'mid' });
  expect(repo.agent(under.id)).toMatchObject({ level: 'mid', model: 'claude-opus-5-6' });
  const manager = add({ roleId: 'yazilim-y' });
  expect(repo.departments(P).find((d) => d.id === repo.agent(manager.id)!.departmentId)?.name).toBe('Yazılım');
});

it('web yalnızca açıkça izin verilen oturumda, herkese açık adreslere ve site başına onayla', () => {
  const fetch = (url: string) => judge(root, 'WebFetch', { url }, 'write', true);
  expect(judge(root, 'WebSearch', { query: 'pwa' }).action).toBe('deny');
  expect(judge(root, 'WebSearch', { query: 'pwa' }, 'write', true).action).toBe('allow');
  expect(fetch('https://react.dev/learn')).toMatchObject({ action: 'ask', command: 'https://react.dev' });
  for (const url of ['http://localhost:4317/api', 'http://127.0.0.1/', 'http://[::1]/', 'http://2130706433/', 'file:///C:/x', 'http://nas/', 'https://a:b@x.com/', '']) expect(fetch(url).action).toBe('deny');
});

import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { tierModels, type CreateRoleBody, type LockedField } from '@orca/shared';
import { openDatabase } from '../src/db/database.ts';
import { seedTeam } from '../src/org/demo.ts';
import { taskModel, tierProblem } from '../src/org/tiers.ts';
import { until } from './helpers.ts';
import { answer, app, at, count, create, ok, on, P, pending, plan, requests, root, setup, task, view, write } from './team-harness.ts';

setup();

const org = () => app.orca.org;
const agent = (id: string) => app.orca.repo.agent(id)!;
const team = () => app.orca.repo.agents(P);
const child = (roleId: string, managerId: string) => org().createAgent({ projectId: P, roleId, managerId });
const role = (extra: Partial<CreateRoleBody> = {}): CreateRoleBody => ({
  name: 'SEO Uzmanı', icon: 'search', kind: 'specialist', tier: 'fast', instructions: 'Başlık ve açıklamaları düzelt.', permission: 'developer', ...extra,
});

describe('kabul: kullanıcının rolü ve kilitli model', () => {
  it('kullanıcının eklediği rolden ajan sonraki işte görev alır', async () => {
    const seo = org().createAgent({ projectId: P, roleId: org().createRole(role()).id, managerId: at('yazilim-y') });
    expect(seo).toMatchObject({ name: 'SEO Uzmanı', departmentId: at('d-yazilim'), model: 'claude-haiku-5-5' });
    on['plan:orkestrator'] = () => plan([task('a', 'x', { agentId: seo.id })]);
    on.work = (r) => { write(r, 'seo.txt', 'seo\n'); return ok('SEO hazır'); };
    await create();
    await answer('plan');
    await pending('final');
    expect(requests[0]!.systemPrompt).toContain(`SEO Uzmanı (kimlik: ${seo.id}, uzman): Başlık ve açıklamaları düzelt.`);
    const work = requests.find((r) => r.purpose === 'work')!;
    expect(work).toMatchObject({ agentId: seo.id, model: 'claude-haiku-5-5', access: 'write' });
    expect(work.systemPrompt).toContain('Kullanıcının bu ajana özel talimatı');
  });

  it('orkestratör kullanıcının rolünden ajan önerir', async () => {
    const seo = org().createRole(role());
    on['plan:orkestrator'] = () => plan([task('a', 'x', { agentId: 'yeni' })], { newAgents: [{ id: 'yeni', roleId: seo.id, managerId: at('yazilim-y'), reason: 'Arama görünürlüğü' }] });
    on.work = (r) => { write(r, 'seo.txt', 'seo\n'); return ok('SEO hazır'); };
    await create();
    const { plan: preview } = await pending('plan');
    expect(requests[0]!.systemPrompt).toContain(`${seo.id} (SEO Uzmanı: Başlık`);
    expect(preview!.newAgents).toEqual([{
      id: 'yeni', name: 'SEO Uzmanı', icon: 'search', managerId: at('yazilim-y'), managerName: 'Yazılım Yöneticisi', reason: 'Arama görünürlüğü', model: 'claude-haiku-5-5',
    }]);
    expect(preview!.tasks[0]).toMatchObject({ agentName: 'SEO Uzmanı', tier: 'fast' });
    expect(() => org().removeRole(seo.id)).toThrow('Süren iş');
    await answer('plan');
    await pending('final');
    expect(team().find((a) => a.roleId === seo.id)?.instructions).toBe('Başlık ve açıklamaları düzelt.');
  });

  it('orkestratörün seçtiği seviye uygulanır, kilitli model değişmez', async () => {
    org().setModel(at('frontend'), { connectionId: 'claude', model: 'claude-haiku-5-5' });
    expect(agent(at('frontend')).locked).toEqual(['model']);
    const strong = { complexity: 4, tier: 'strong' as const };
    on['plan:orkestrator'] = () => plan([task('a', 'backend', strong), task('b', 'frontend', { ...strong, dependsOn: ['a'] }), task('c', 'uiux', { dependsOn: ['b'] })]);
    // Aynı ekipten iki uzman doğrudan görev alamaz, bu yüzden frontend tasarım ekibine geçer.
    org().updateAgent(at('frontend'), { managerId: at('orkestrator') });
    on['work:frontend'] = (r) => { write(r, 'web/a.txt', 'a'); return ok('tamam'); };
    await create();
    const preview = (await pending('plan')).plan!;
    expect(preview.tasks.map((t) => [t.tier, t.model, t.modelReason])).toEqual([
      ['strong', 'claude-opus-5-6', 'işin zorluğuna göre'],
      ['balanced', 'claude-haiku-5-5', 'modeli sen kilitledin'],
      ['balanced', 'claude-sonnet-5-6', 'rolün varsayılanı'],
    ]);
    // Kullanıcının görev seçimi her şeyin önündedir.
    await app.orca.agentRuns.resolveApproval((await pending('plan')).approvalId, 'approved', { c: 'fast' });
    await pending('final');
    const used = (key: string) => requests.find((r) => r.purpose === 'work' && r.agentId === at(key))!.model;
    expect([used('backend'), used('frontend'), used('uiux')]).toEqual(['claude-opus-5-6', 'claude-haiku-5-5', 'claude-haiku-5-5']);
    // İnceleme, ajanın kendi modeliyle yapılır.
    expect(requests.find((r) => r.purpose === 'review')!.model).toBe('claude-opus-5-6');
  });

  it('kullanıcı "otomatik ekle" dediyse yalnızca iş planı sorulur', async () => {
    org().updateProject(P, { autoTeam: true });
    on['plan:orkestrator'] = () => plan([task('a', 'x', { agentId: 'yeni' })], { newAgents: [{ id: 'yeni', roleId: 'yazar', managerId: at('yazilim-y'), reason: 'Belge' }] });
    await create();
    const { plan: preview, detail } = await pending('plan');
    const writer = team().find((a) => a.roleId === 'yazar')!;
    expect(preview!.newAgents).toEqual([]);
    expect(preview!.tasks[0]!.agentId).toBe(writer.id);
    expect(detail).not.toContain('Ekibe eklenecek');
  });
});

describe('model önceliği', () => {
  const a = { kind: 'specialist' as const, model: 'özel', tier: 'balanced' as const, locked: [] as LockedField[] };
  const model = (extra: object, choice: object, provider: 'claude-code' | 'openai' = 'claude-code') => taskModel({ ...a, ...extra }, tierModels({ provider, tiers: {} }), choice).model;
  it('kullanıcının görev seçimi > kilit > orkestratör > ajanın modeli', () => {
    expect(model({ locked: ['model'] }, { userTier: 'expert', tier: 'fast' })).toBe('claude-fable-5-2');
    expect(model({ locked: ['model'] }, { tier: 'fast', risky: true })).toBe('özel');
    expect(model({}, { tier: 'fast' })).toBe('claude-haiku-5-5');
    expect(model({}, { tier: 'fast', risky: true })).toBe('claude-opus-5-6');
    expect(model({}, { risky: true })).toBe('claude-opus-5-6');
    expect(model({}, {})).toBe('özel');
    expect(model({}, { tier: 'fast' }, 'openai')).toBe('özel');
    expect(model({ kind: 'manager' }, { userTier: 'fast' })).toBe('özel');
  });
  it('seviye karmaşıklıktan en çok bir basamak, gerekçeyle ayrılır', () => {
    const t = { title: 'x', complexity: 1 };
    expect(tierProblem({ ...t, tier: 'fast' })).toBeNull();
    expect(tierProblem({ ...t, tier: 'balanced' })).toContain('nedenini');
    expect(tierProblem({ ...t, tier: 'balanced', tierReason: 'ince iş' })).toBeNull();
    expect(tierProblem({ ...t, tier: 'strong', tierReason: 'olsun' })).toContain('en çok bir basamak');
  });
});

describe('ekip ağacı', () => {
  it('döngüyü, uzmana bağlamayı ve beşten derin ekibi reddeder', () => {
    expect(() => org().updateAgent(at('yazilim-y'), { managerId: at('backend') })).toThrow('uzman');
    expect(() => org().updateAgent(at('orkestrator'), { managerId: at('yazilim-y') })).toThrow('taşınamaz');
    const alt = child('yazilim-y', at('yazilim-y'));
    expect(alt.name).toBe('Yazılım Yöneticisi 2');
    expect(() => org().updateAgent(at('yazilim-y'), { managerId: alt.id })).toThrow('kendi altındaki');
    const alt2 = child('yazilim-y', alt.id);
    const leaf = child('backend', alt2.id);
    expect(leaf.managerId).toBe(alt2.id);
    const alt3 = child('yazilim-y', alt2.id);
    expect(() => child('backend', alt3.id)).toThrow('5 katman');
    expect(() => org().createAgent({ projectId: P, roleId: 'tasarim-y', managerId: at('orkestrator'), above: at('yazilim-y') })).toThrow('5 katman');
  });

  it('taşınan ajan kilitlenir ve yeni departmana geçer, araya yönetici girer', () => {
    org().updateAgent(at('backend'), { managerId: at('kalite-y') });
    expect(agent(at('backend'))).toMatchObject({ departmentId: at('d-kalite'), locked: ['managerId'] });
    const middle = org().createAgent({ projectId: P, roleId: 'yazilim-y', managerId: at('yazilim-y'), above: at('frontend') });
    expect(agent(at('frontend')).managerId).toBe(middle.id);
    expect(middle).toMatchObject({ managerId: at('yazilim-y'), departmentId: at('d-yazilim') });
    expect(() => org().createAgent({ projectId: P, roleId: 'backend', managerId: at('kalite-y'), above: at('test') })).toThrow('yalnızca yönetici');
    org().updateAgent(at('backend'), { unlock: ['managerId'] });
    expect(agent(at('backend')).locked).toEqual([]);
  });

  it('çıkarılan yöneticinin ekibi üstüne bağlanır, süren işte çıkarılmaz', async () => {
    expect(() => org().removeAgent(at('orkestrator'))).toThrow('silinemez');
    org().removeAgent(at('tasarim-y'));
    expect(agent(at('uiux')).managerId).toBe(at('orkestrator'));
    expect(team().some((a) => a.id === at('tasarim-y'))).toBe(false);
    expect(() => org().updateAgent(at('tasarim-y'), { name: 'x' })).toThrow('bulunamadı');
    on['plan:orkestrator'] = () => plan([task('a', 'uiux')]);
    await create();
    await pending('plan');
    expect(() => org().removeAgent(at('uiux'))).toThrow('Süren iş');
  });

  it('iç içe yöneticiler işi böler, altı boş yöneticiye görev verilmez', async () => {
    const middle = org().createAgent({ projectId: P, roleId: 'yazilim-y', managerId: at('yazilim-y'), above: at('backend') });
    const empty = child('yazilim-y', at('yazilim-y'));
    on['plan:orkestrator'] = () => plan([task('a', 'yazilim-y')]);
    on['plan:yazilim-y'] = () => ({ summary: 'y', tasks: [task('x', 'x', { agentId: middle.id })] });
    on[`plan:${middle.id.split(':')[1]!}`] = () => ({ summary: 'm', tasks: [task('x', 'backend')] });
    await create();
    await answer('plan');
    await pending('final');
    expect(requests.find((r) => r.purpose === 'plan' && r.agentId === at('yazilim-y'))!.systemPrompt).not.toContain(empty.id);
    expect(count('work', 'backend')).toBe(1);
    // Uzmanın teslimini en yakın yöneticisi inceler, birleşen bütünü kalite adımı denetler.
    expect(requests.filter((r) => r.purpose === 'review').map((r) => r.agentId)).toEqual([middle.id]);
  });
});

describe('yetki', () => {
  it('okur yetkili ajan dosya yazamaz, inceleyici yalnızca onaylı kontrolü çalıştırır', async () => {
    app.orca.repo.setChecks(P, { setup: '', commands: [{ name: 'test', command: 'npm test' }] });
    org().updateAgent(at('backend'), { permission: 'reviewer' });
    const seen: boolean[] = [];
    on['plan:orkestrator'] = () => plan([task('a', 'backend')]);
    on['work:backend'] = async (r) => {
      expect(r.access).toBe('read');
      const ask = async (tool: string, input: Record<string, unknown>) => { seen.push((await r.authorize(tool, input)).allow); };
      await ask('Bash', { command: 'npm test' });
      await ask('Bash', { command: 'npm test && node x.js' });
      await ask('Write', { file_path: 'a.txt' });
      await ask('Read', { file_path: 'menu.txt' });
      write(r, 'artik.txt', 'kontrol çıktısı');
      return ok('İncelendi');
    };
    await create();
    await answer('plan');
    await until(() => view().run?.status === 'completed');
    expect(seen).toEqual([true, false, false, true]);
    expect(() => org().updateAgent(at('yazilim-y'), { permission: 'developer' })).toThrow('uzmanlarda');
  });
});

describe('departman, rol ve şablon', () => {
  it('departman silinince içindekiler üstüne geçer, kendi altına taşınamaz', () => {
    const alt = org().createDepartment({ projectId: P, name: 'Altyapı', parentId: at('d-yazilim') });
    expect(alt.color).toBe('#c9a36a');
    expect(() => org().updateDepartment(at('d-yazilim'), { parentId: alt.id })).toThrow('kendi altına');
    org().updateAgent(at('backend'), { departmentId: alt.id });
    org().removeDepartment(alt.id);
    expect(agent(at('backend')).departmentId).toBe(at('d-yazilim'));
  });

  it('hazır rol değişmez, adlar benzersizdir, yönetici rolü yazma yetkisi almaz', () => {
    expect(() => org().updateRole('backend', { name: 'x' })).toThrow('Hazır');
    expect(() => org().createRole(role({ name: 'teknik yazar' }))).toThrow('Bu adda');
    const boss = org().createRole(role({ name: 'Veri Yöneticisi', kind: 'manager' }));
    expect(org().roles().at(-1)).toMatchObject({ permission: 'readonly', builtin: false });
    const made = child(boss.id, at('orkestrator'));
    org().updateRole(boss.id, { name: 'Veri Lideri' });
    org().removeRole(boss.id);
    expect(agent(made.id).name).toBe('Veri Yöneticisi');
  });

  it('şablon başka projede aynı ekibi kurar', () => {
    org().createDepartment({ projectId: P, name: 'Altyapı', parentId: at('d-yazilim') });
    org().createAgent({ projectId: P, roleId: 'tasarim-y', managerId: at('yazilim-y'), above: at('backend'), name: 'Arka Uç Lideri' });
    org().updateAgent(at('orkestrator'), { instructions: 'Kısa plan yap.' });
    org().setModel(at('frontend'), { connectionId: 'codex', model: 'gpt-x' });
    org().removeAgent(at('uiux'));
    const { id } = org().saveTemplate(P, 'Web ekibi');
    expect(() => org().saveTemplate(P, 'web ekibi')).toThrow('Bu adda');
    app.orca.repo.insertProject({ id: 'iki', name: 'İki', path: `${root}2`, sample: false });
    seedTeam(app.orca.repo, 'iki');
    org().applyTemplate('iki', id);
    const shape = (project: string) => {
      const all = app.orca.repo.agents(project);
      const departments = app.orca.repo.departments(project);
      return all.map((a) => [a.name, all.find((b) => b.id === a.managerId)?.name, departments.find((d) => d.id === a.departmentId)?.name, a.model, a.instructions, a.locked.join()]).sort();
    };
    expect(shape('iki')).toEqual(shape(P));
    expect(app.orca.repo.departments('iki').map((d) => d.name).sort()).toEqual(['Altyapı', 'Kalite', 'Tasarım', 'Yazılım']);
    expect(app.orca.repo.agent('iki:orkestrator')?.kind).toBe('orchestrator');
    expect(() => org().applyTemplate('demo', id)).toThrow('Örnek');
    expect(org().templates()).toMatchObject([{ name: 'Web ekibi', agents: 9 }]);
    org().removeTemplate(id);
    expect(org().templates()).toEqual([]);
  });

  it('örnek projenin başlangıç ekibi silinmez, eklenen ajan silinir', () => {
    expect(() => org().removeAgent('demo:backend')).toThrow('simülasyonda');
    const extra = org().createAgent({ projectId: 'demo', roleId: 'backend', managerId: 'demo:yazilim-y' });
    org().removeAgent(extra.id);
    expect(app.orca.repo.agents('demo')).toHaveLength(9);
  });
});

it('eski veritabanında elle seçilmiş modeller kilitli sayılır', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'orca gecis ')), 'orca.db');
  openDatabase(path).close();
  const db = new DatabaseSync(path);
  // Altıncı sürümden öncesine döner.
  db.exec(`DELETE FROM connections WHERE id = 'copilot'; DROP TABLE settings; DROP INDEX events_run; DROP TABLE roles; DROP TABLE templates; ALTER TABLE projects DROP COLUMN auto_team; ALTER TABLE projects DROP COLUMN budget_usd; ALTER TABLE projects DROP COLUMN method; ALTER TABLE projects DROP COLUMN wip_limit; ALTER TABLE projects DROP COLUMN launch; ALTER TABLE runs DROP COLUMN cost_usd;
    ALTER TABLE agents DROP COLUMN instructions; ALTER TABLE agents DROP COLUMN permission; ALTER TABLE agents DROP COLUMN locked_fields; ALTER TABLE agents DROP COLUMN level;
    INSERT INTO projects (id, name, path) VALUES ('p', 'p', '');`);
  const add = db.prepare(`INSERT INTO agents (id, project_id, name, icon, kind, tier, model, connection_id, context, position, role_id) VALUES (?, 'p', '', '', ?, ?, ?, ?, '{}', 0, ?)`);
  add.run('a', 'specialist', 'balanced', 'claude-sonnet-5-6', 'claude', 'backend');
  add.run('b', 'specialist', 'strong', 'claude-haiku-5-5', 'claude', 'inceleyici');
  add.run('c', 'manager', 'strong', 'claude-opus-5-6', 'codex', 'kalite-y');
  db.exec('PRAGMA user_version = 5');
  db.close();
  const next = openDatabase(path);
  expect(next.prepare('SELECT permission, locked_fields FROM agents ORDER BY id').all().map((r) => ({ ...r }))).toEqual([
    { permission: 'developer', locked_fields: '[]' }, { permission: 'reviewer', locked_fields: '["model"]' }, { permission: 'readonly', locked_fields: '["model"]' },
  ]);
  next.close();
});

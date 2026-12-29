import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Connection, ModelOption } from '@orca/shared';
import { assign, guessTiers, ModelPool, type Supply } from '../src/connections/pool.ts';
import { QuotaError } from '../src/providers/quota.ts';
import { until } from './helpers.ts';
import { answer, app, at, boot, call, create, nameOf, ok, on, P, pending, plan, requests, setup, task, view, write } from './team-harness.ts';

const models = (...ids: string[]): ModelOption[] => ids.map((id) => ({ id, name: id, note: '' }));
const supply = (id: string, tiers: Supply['tiers'], extra: Partial<Supply> = {}): Supply => ({ connection: { id, label: id } as Connection, models: [], tiers, paid: false, ...extra });
const full = { fast: 'f', balanced: 'b', strong: 's' };
const need = (id: string, extra = {}) => ({ id, tier: 'balanced' as const, reviewer: false, web: false, ...extra });

describe('model havuzu', () => {
  it('seviyeyi addan çıkarır, sohbet dışı modeli ve büyük kataloğu atlar', () => {
    expect(guessTiers(models('gpt-5-mini', 'gpt-6-mini', 'gpt-6', 'claude-opus-5', 'text-embedding-3-large'))).toEqual({ fast: 'gpt-6-mini', balanced: 'gpt-6', strong: 'claude-opus-5' });
    expect(guessTiers(models(...Array.from({ length: 61 }, (_, i) => `m-${i}`)))).toEqual({});
  });

  it('modelleri alınamayan bağlantıyı hazır saymaz', async () => {
    const c = (id: string) => ({ id, provider: 'codex', tiers: {}, hasKey: false, headerNames: [] }) as unknown as Connection;
    const pool = new ModelPool((id) => (id === 'a' ? Promise.resolve(models('gpt-6')) : Promise.reject(new Error('oturum yok'))));
    await pool.load([c('a'), c('b')]);
    expect(pool.ready([c('a'), c('b')]).map((s) => s.connection.id)).toEqual(['a']);
  });

  it('işi bağlantılara dağıtır, inceleyiciyi yazandan ayırır', () => {
    const got = assign([need('i', { reviewer: true }), need('x', { connectionId: 'c' })], [supply('c', full), supply('d', full)], [{ connectionId: 'd', kind: 'orchestrator', permission: 'readonly' }]);
    expect([got.get('x')?.connectionId, got.get('i')?.connectionId]).toEqual(['c', 'd']);
  });

  it('zayıf modeli, kullanılmayan ücretli bağlantıyı ve web aramasız aracı kendiliğinden seçmez', () => {
    const all = [supply('claude', full, { web: true }), supply('zayif', { fast: 'f' }), supply('ucretli', full, { paid: true }), supply('websiz', full)];
    const team = [{ connectionId: 'claude', kind: 'orchestrator' as const, permission: 'readonly' as const }];
    expect(assign([need('a', { web: true })], all, team).get('a')?.connectionId).toBe('claude');
    expect(assign([need('a')], all.slice(0, 3), team).get('a')?.connectionId).toBe('claude');
    expect(assign([need('a')], all.slice(2, 3), team).size).toBe(0);
  });
});

describe('işte', () => {
  setup();
  const lists: Record<string, ModelOption[]> = { claude: models('claude-sonnet-5-6'), codex: models('gpt-6-mini', 'gpt-6', 'gpt-6-pro') };
  const restart = async () => {
    await app.close();
    await boot(undefined, (c) => (lists[c.id] ? Promise.resolve(lists[c.id]!) : Promise.reject(new Error('yok'))));
  };
  const agent = (key: string) => app.orca.repo.agent(at(key))!;
  const texts = () => view().messages.map((m) => m.content).join('\n');
  const work = () => requests.filter((r) => r.purpose === 'work' && nameOf(r.agentId) === 'backend');
  const onCodex = () => app.orca.repo.updateAgent({ ...agent('backend'), connectionId: 'codex', model: 'gpt-6' });
  const dry = () => {
    const good = on['work:backend']!;
    on['work:backend'] = (r) => { if (r.model.startsWith('gpt')) { write(r, 'server/yarim.txt', 'x'); throw new QuotaError('kullanım sınırı doldu'); } return good(r); };
  };

  it('orkestratör bütün bağlantıları görür, seçimi planda ve kurulan ajanda aynıdır', async () => {
    await restart();
    const hire = { id: 'yeni', roleId: 'backend', managerId: at('yazilim-y'), reason: 'gerekli' };
    let first = true;
    on['plan:orkestrator'] = () => {
      const connectionId = first ? 'olmayan' : 'codex';
      first = false;
      return plan([task('a', 'x', { agentId: 'yeni' })], { newAgents: [{ ...hire, connectionId }] });
    };
    on.work = (r) => { write(r, 'server/a.txt', 'a'); return ok('tamam'); };
    await create();
    const [added] = (await pending('plan')).plan!.newAgents;
    expect(requests[0]!.systemPrompt).toContain('- codex: Codex. fast: gpt-6-mini, balanced: gpt-6, strong: gpt-6-pro');
    expect(requests[1]!.prompt).toContain('olmayan bağlantısı kullanılamaz');
    expect(added).toMatchObject({ connectionId: 'codex', connection: 'Codex' });
    await answer('plan');
    await pending('final');
    const made = app.orca.repo.agents(P).filter((a) => a.roleId === 'backend').at(-1)!;
    expect(made).toMatchObject({ connectionId: 'codex', model: added!.model });
  });

  it('kota dolunca başka modele geçer, haber verir ve iş durmadan biter', async () => {
    await restart();
    onCodex();
    dry();
    await create();
    await answer('plan');
    await pending('final');
    expect(texts()).toContain('Codex kullanan ajanları başka modele geçirdim');
    expect(texts()).not.toContain('İş duraklatıldı');
    expect(agent('backend')).toMatchObject({ connectionId: 'claude', locked: [] });
    expect(work().at(-1)!.prompt).toContain('## Görev tanımı');

    const { path, content } = (await call('GET', `/api/agents/${encodeURIComponent(at('backend'))}/record`)).json() as { path: string; content: string };
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, 'utf8')).toBe(content);
    for (const text of ['- Birim: Yazılım', '- Bağlı olduğu yönetici: Yazılım Yöneticisi', '## Yapacağı iş', '## Yaptığı iş', 'API hazır']) expect(content).toContain(text);
  });

  it('ayar kapalıysa veya modeli kullanıcı seçtiyse geçmez, iş duraklar', async () => {
    await restart();
    dry();
    app.orca.org.setModel(at('backend'), { connectionId: 'codex', model: 'gpt-6' });
    await create();
    await answer('plan');
    const paused = () => until(() => view().run?.status === 'paused' || undefined);
    await paused();
    expect(texts()).toContain('Modelini sen seçtiğin için değiştirmediklerim');
    app.orca.org.updateAgent(at('backend'), { unlock: ['model'] });
    app.orca.agentRuns.saveSettings({ maxSessions: 4, maxPerProvider: 3, autoSwitch: false, language: 'tr' });
    await app.orca.agentRuns.resume(view().run!.id);
    await paused();
    expect(agent('backend').connectionId).toBe('codex');
    expect(texts()).not.toContain('başka modele geçirdim');
  });
});

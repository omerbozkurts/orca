import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QuotaError } from '../src/providers/quota.ts';
import { until } from './helpers.ts';
import { accept, answer, app, at, create, nameOf, ok, on, P, pending, requests, setup, view, write } from './team-harness.ts';

setup();
/** Bağlantı eklenirken model listesi istenir. */
const list = createServer((_, res) => { res.end(JSON.stringify({ data: [{ id: 'uzak-x' }] })); });
beforeAll(() => new Promise<void>((resolve) => { list.listen(0, '127.0.0.1', resolve); }));
afterAll(() => { list.close(); list.closeAllConnections(); });
const org = () => app.orca.org;
const texts = () => view().messages.map((m) => m.content).join('\n');
const paused = () => until(() => view().run?.status === 'paused' || undefined);
const resume = () => app.orca.agentRuns.resume(view().run!.id);
const work = (agent: string) => requests.filter((r) => r.purpose === 'work' && nameOf(r.agentId) === agent);
const paid = async (prices: Record<string, { input: number; output: number }> = {}) => {
  const c = await app.orca.connections.create({ provider: 'compatible', label: 'Uzak', format: 'openai', headers: {}, baseUrl: `http://127.0.0.1:${(list.address() as AddressInfo).port}/v1`, apiKey: 'anahtar' });
  app.orca.connections.update(c.id, { prices });
  return c.id;
};

describe('iki sağlayıcı bir işte', () => {
  it('birlikte çalışır, bağlantının seviye eşlemesi kullanılır', async () => {
    app.orca.connections.update('codex', { tiers: { fast: 'gpt-mini', balanced: 'gpt-mini', strong: 'gpt-mini', expert: 'gpt-mini' } });
    org().setModel(at('backend'), { connectionId: 'codex', model: 'gpt-buyuk' });
    await create();
    await answer('plan');
    await pending('final');
    expect(work('backend')[0]!.model).toBe('gpt-buyuk');
    expect(work('frontend')[0]!.model).toMatch(/^claude-/);
    expect(requests.every((r) => r.target === undefined)).toBe(true);
  });

  it('kotası dolan yalnızca kendini durdurur, model değişince başka sağlayıcı baştan devralır', async () => {
    org().setModel(at('backend'), { connectionId: 'codex', model: 'gpt-x' });
    const good = on['work:backend']!;
    on['work:backend'] = (r) => { write(r, 'server/yarim.txt', 'x'); throw new QuotaError('kullanım sınırı doldu'); };
    await create();
    await answer('plan');
    await paused();
    expect(work('frontend')).toHaveLength(1);
    expect(work('backend')).toHaveLength(1);
    expect(texts()).toContain('Codex: kullanım sınırı doldu.');
    expect(texts()).toContain('İş duraklatıldı');
    on['work:backend'] = good;
    org().setModel(at('backend'), { connectionId: 'claude', model: 'claude-haiku-5-5' });
    await resume();
    await pending('final');
    expect(work('backend').at(-1)).toMatchObject({ resumeRef: undefined });
    expect(work('backend').at(-1)!.prompt).toContain('başka bir model yarıda bıraktı');
  });

  it('kota açılınca aynı bağlantı kendi oturumunu sürdürür', async () => {
    org().setModel(at('backend'), { connectionId: 'codex', model: 'gpt-x' });
    let full = true;
    on['work:backend'] = () => { if (full) throw new QuotaError('doldu'); return ok('tamam'); };
    await create();
    await answer('plan');
    await paused();
    full = false;
    await resume();
    await pending('final');
    expect(work('backend').at(-1)!.resumeRef).toMatch(/^work-\d+$/);
  });
});

describe('bütçe', () => {
  it('fiyatı bilinmeyen modeli başlatmaz, bütçe dolunca durur, artırılınca sürer', async () => {
    const id = await paid();
    org().setModel(at('backend'), { connectionId: id, model: 'uzak-x' });
    org().updateProject(P, { budgetUsd: 1 });
    await create();
    await answer('plan');
    await paused();
    expect(work('backend')).toHaveLength(0);
    expect(texts()).toContain('uzak-x için fiyat gerekli');

    // 10 girdi belirteci 1 dolar tutar.
    app.orca.connections.update(id, { prices: { 'uzak-x': { input: 100_000, output: 0 } } });
    let first = true;
    on['review:yazilim-y'] = (r) => {
      if (!first || !r.prompt.includes('API hazır')) return accept;
      first = false;
      return { verdict: 'revise', feedback: 'düzelt', criteria: [] };
    };
    await resume();
    await paused();
    expect(texts()).toContain('iş bütçesi (1 $) doldu');
    expect(view().usage[at('backend')]!.cost).toBeCloseTo(1);
    org().updateProject(P, { budgetUsd: 5 });
    await resume();
    await pending('final');
    expect(app.orca.repo.runCost(view().run!.id)).toBeCloseTo(2);
    expect(work('backend').at(-1)!.target?.key).toBe('anahtar');
  });
});

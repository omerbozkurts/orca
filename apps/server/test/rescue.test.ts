import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AppError } from '../src/errors.ts';
import { until } from './helpers.ts';
import { P, accept, answer, app, at, call, count, create, git, nameOf, ok, on, pending, plan, read, requests, setup, status, task, view, write } from './team-harness.ts';

setup();
const lost = () => { throw new AppError(409, 'Ajan 60 adımda bitiremedi'); };
const said = (text: string) => view().messages.some((m) => m.content.includes(text));
const paused = () => until(() => view().run?.status === 'paused');

describe('başarısız görev', () => {
  it('yöneticisi yeniden dener, öteki ajanlar durmaz', async () => {
    const { 'work:backend': backend } = on;
    on['work:backend'] = (r) => { if (count('work', 'backend') === 1) { write(r, 'server/yarim.txt', 'y'); lost(); } return backend!(r); };
    on.rescue = () => ({ action: 'retry', note: 'Küçük adımlarla ilerle', tasks: [] });
    await create();
    await answer('plan');
    await answer('final');
    const [first, second] = requests.filter((r) => r.purpose === 'work' && nameOf(r.agentId) === 'backend');
    expect(requests.find((r) => r.purpose === 'rescue')).toMatchObject({ agentId: at('yazilim-y'), access: 'read', cwd: first!.cwd });
    expect(second!.resumeRef).toBeUndefined();
    expect(second!.prompt).toContain('backend hedefi');
    expect(second!.prompt).toContain('Ajan 60 adımda bitiremedi');
    expect(second!.prompt).toContain('Küçük adımlarla ilerle');
    expect(count('work', 'frontend')).toBe(1);
    // Yarıda kalan dosya yeni oturumda da duruyordu.
    expect(read('server/yarim.txt')).toBe('y');
    expect(said('yeniden denenecek')).toBe(true);
    expect(app.orca.repo.events(P, 0).filter((e) => e.type === 'run.status_changed' && e.payload.to === 'paused')).toEqual([]);
  });

  it('daha güçlü model yalnızca uygunsa seçilir ve kullanılır', async () => {
    on['plan:orkestrator'] = () => plan([task('a', 'backend', { tier: 'balanced' })]);
    on['work:backend'] = (r) => { if (r.model !== 'claude-opus-5-6') lost(); write(r, 'a.txt', 'a'); return ok('a'); };
    on.rescue = () => ({ action: 'stronger', note: 'Zor iş', tasks: [] });
    await create();
    await answer('plan');
    await pending('final');
    expect(requests.filter((r) => r.purpose === 'work').map((r) => r.model)).toEqual(['claude-sonnet-5-6', 'claude-opus-5-6']);
    expect(requests.find((r) => r.purpose === 'rescue')!.systemPrompt).toContain('claude-opus-5-6');
  });

  it('kullanıcının kilitlediği modelde güçlü model seçeneği sunulmaz', async () => {
    await call('PUT', `/api/agents/${encodeURIComponent(at('backend'))}/model`, { connectionId: 'claude', model: 'claude-haiku-5-5' });
    on['plan:orkestrator'] = () => plan([task('a', 'backend')]);
    on['work:backend'] = lost;
    on.rescue = () => ({ action: 'stronger', note: 'Zor iş', tasks: [] });
    await create();
    await answer('plan');
    await paused();
    // Geçersiz karar bir kez geri gönderilir, sonra iş kullanıcıya kalır.
    expect(requests.filter((r) => r.purpose === 'rescue').map((r) => r.systemPrompt.includes('- stronger'))).toEqual([false, false]);
    expect(count('work')).toBe(1);
  });

  it('bölünen görevin yerine parçaları geçer, bekleyen görev onları bekler', async () => {
    on['plan:orkestrator'] = () => plan([task('a', 'yazilim-y')]);
    on['plan:yazilim-y'] = () => ({ summary: 'y', tasks: [task('x', 'backend', { title: 'Büyük iş' }), task('z', 'frontend', { dependsOn: ['x'] })] });
    on['work:backend'] = (r) => {
      if (r.prompt.includes('Büyük iş')) lost();
      const part = r.prompt.startsWith('Görev: Parça 1') ? '1' : '2';
      write(r, `p${part}.txt`, part);
      return ok(part);
    };
    on['work:frontend'] = (r) => { expect([existsSync(join(r.cwd, 'p1.txt')), existsSync(join(r.cwd, 'p2.txt'))]).toEqual([true, true]); return ok('f'); };
    on.rescue = () => ({ action: 'split', note: 'Çok büyük', tasks: [task('m', 'backend', { title: 'Parça 1' }), task('n', 'backend', { title: 'Parça 2', dependsOn: ['m'] })] });
    await create();
    await answer('plan');
    await answer('final');
    expect(status('backend').sort()).toEqual(['cancelled', 'done', 'done']);
    const front = Object.values(view().tasks).find((t) => t.agentId === at('frontend'))!;
    expect(front.dependsOn.map((d) => view().tasks[d]!.title)).toEqual(['Parça 1', 'Parça 2']);
    expect([read('p1.txt'), read('p2.txt')]).toEqual(['1', '2']);
  });

  it('iki kurtarmadan sonra durur, sürdürünce sayaç baştan başlar', async () => {
    on['plan:orkestrator'] = () => plan([task('a', 'backend')]);
    let broken = true;
    on['work:backend'] = (r) => { if (broken) lost(); write(r, 'a.txt', 'a'); return ok('a'); };
    on.rescue = () => ({ action: 'retry', note: 'Bir daha', tasks: [] });
    const id = await create();
    await answer('plan');
    await paused();
    expect([count('work'), count('rescue')]).toEqual([3, 2]);
    expect(said('2 yeniden deneme de yetmedi')).toBe(true);
    expect(status('backend')).toEqual(['failed']);
    broken = false;
    await app.orca.agentRuns.resume(id);
    await answer('final');
    expect([count('work'), count('rescue')]).toEqual([4, 2]);
  });

  it('kullanıcıya taşınan görevde neden yazar, iptal yarım dosyaları dalda bırakır', async () => {
    on['plan:orkestrator'] = () => plan([task('a', 'backend')]);
    on['work:backend'] = (r) => { write(r, 'yarim.txt', 'y'); lost(); };
    on.rescue = () => ({ action: 'escalate', note: 'Anahtarı yenile', tasks: [] });
    const id = await create();
    await answer('plan');
    await paused();
    expect(said('Anahtarı yenile')).toBe(true);
    await app.orca.agentRuns.cancel(id);
    expect(status('backend')).toEqual(['cancelled']);
    const branch = git('branch', '--list', `orca/${id.slice(0, 8)}/t-*`).replace(/^[+* ]+/, '');
    expect(git('show', `${branch}:yarim.txt`)).toBe('y');
  });

  it('düzeltme turunda düşen görev, istenen düzeltmeyi unutmaz', async () => {
    on['plan:orkestrator'] = () => plan([task('a', 'backend')]);
    on['work:backend'] = (r) => { if (count('work') === 2) lost(); write(r, 'a.txt', String(count('work'))); return ok('a'); };
    on.review = () => (count('review') === 1 ? { verdict: 'revise', feedback: 'Adı düzelt', criteria: [] } : accept);
    on.rescue = () => ({ action: 'retry', note: 'Bir daha', tasks: [] });
    await create();
    await answer('plan');
    await pending('final');
    expect(requests.filter((r) => r.purpose === 'work')[2]!.prompt).toContain('Adı düzelt');
  });
});


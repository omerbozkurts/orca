import { describe, expect, it } from 'vitest';
import { AppError } from '../src/errors.ts';
import { until } from './helpers.ts';
import {
  P, answer, app, at, boot, count, create, git, nameOf, ok, on, pending, plan, read, requests, running, setup, task, untilAborted, view, write,
} from './team-harness.ts';

setup();

describe('ekip işinde düzeltme, kesinti ve iptal', () => {
  it('inceleme düzeltme ister; üç düzeltmeden sonra karar kullanıcıya gelir', async () => {
    on['plan:orkestrator'] = () => plan([task('a', 'backend')]);
    on.review = () => ({ verdict: 'revise', feedback: 'Adı düzelt', criteria: [] });
    await create();
    await answer('plan');
    const escalation = await pending('escalation');
    expect(escalation.title).toContain('3 düzeltme yetmedi');
    expect(count('work', 'backend')).toBe(4);
    const revision = requests.filter((r) => r.purpose === 'work')[1]!;
    expect(revision.prompt).toContain('Adı düzelt');
    expect(revision.resumeRef).toMatch(/^work-/);
    await answer('escalation');
    await answer('final');
    expect(read('server/api.txt')).toBe('api\n');
  });

  it('soru sorar, yanıtla planlar; plan değişikliği yeni plan üretir', async () => {
    on['plan:orkestrator'] = (r) => {
      if (count('plan') === 1) return plan([], { questions: ['Form olsun mu?'] });
      return plan([task('a', r.prompt.includes('Yalnızca') ? 'frontend' : 'backend')]);
    };
    on['work:frontend'] = (r) => { write(r, 'f.txt', 'f'); return ok('f'); };
    const id = await create();
    expect((await pending('clarification')).detail).toBe('Form olsun mu?');
    app.orca.agentRuns.message(id, 'Evet');
    expect((await pending('plan')).detail).toContain('Backend Geliştirici');
    expect(requests[1]).toMatchObject({ prompt: 'Kullanıcının yanıtı: Evet', resumeRef: 'plan-1' });
    app.orca.agentRuns.message(id, 'Yalnızca arayüz');
    expect((await until(() => view().approvals.find((a) => a.detail.includes('Frontend')))).kind).toBe('plan');
    await answer('plan');
    await pending('final');
    // Son onayda yazılan istek, aynı işte yeni bir plan başlatır.
    app.orca.agentRuns.message(id, 'Bir de API ekle');
    await answer('plan');
    await pending('final');
    await answer('final');
    expect([read('f.txt'), read('server/api.txt')]).toEqual(['f', 'api\n']);
  });

  it('sunucu ortada kapanınca iş kaldığı yerden sürer, biten görev yinelenmez', async () => {
    let hang = true;
    const { 'work:backend': backend } = on;
    on['work:backend'] = (r) => (hang ? untilAborted(r) : backend!(r));
    const id = await create();
    await answer('plan');
    await until(() => count('work', 'backend') === 1 && view().messages.some((m) => m.content === 'Tasarım hazır' || m.content.includes('Tasarım')));
    await until(() => Object.values(view().tasks).some((t) => t.agentId === at('frontend') && t.status === 'done'));
    await app.close();
    hang = false;
    await boot();
    expect(view().run?.status).toBe('paused');
    await app.orca.agentRuns.resume(id);
    await pending('final');
    expect([count('work', 'uiux'), count('work', 'frontend'), count('work', 'backend'), count('plan')]).toEqual([1, 1, 2, 3]);
    expect(requests.filter((r) => nameOf(r.agentId) === 'backend')[1]!.resumeRef).toMatch(/^work-/);
    await answer('final');
    expect(read('server/api.txt')).toBe('api\n');
  });

  it('iptal bütün ajanları durdurur, birleşmemiş işler dallarda kalır', async () => {
    on['plan:orkestrator'] = () => plan([task('b', 'yazilim-y')]);
    on['work:backend'] = (r) => { write(r, 'b.txt', 'yarım'); return untilAborted(r); };
    on['work:frontend'] = (r) => { write(r, 'f.txt', 'yarım'); return untilAborted(r); };
    const id = await create();
    await answer('plan');
    await until(() => running === 2);
    await app.orca.agentRuns.cancel(id);
    expect(running).toBe(0);
    expect(git('branch', '--list', 'orca/*').split('\n')).toHaveLength(2);
    expect(git('worktree', 'list').split('\n')).toHaveLength(1);
    expect(git('status', '--porcelain')).toBe('');
    expect(Object.values(view().tasks).every((t) => t.status === 'cancelled')).toBe(true);
  });

  it('geçici hata yeniden denenir; önerilen ajan onayla ekibe katılır', async () => {
    on['plan:orkestrator'] = () => plan([task('a', 'x', { agentId: 'yeni' })], { newAgents: [{ id: 'yeni', roleId: 'yazar', managerId: at('yazilim-y'), reason: 'Belge gerekli' }] });
    let tries = 0;
    on.work = (r) => { if (++tries < 3) throw new AppError(502, 'Yoğun'); write(r, 'belge.md', 'b'); return ok('Belge'); };
    await create();
    expect((await pending('plan')).detail).toContain('Ekibe eklenecek: Teknik Yazar, Yazılım Yöneticisi altında');
    expect(app.orca.repo.agents(P)).toHaveLength(9);
    await answer('plan');
    await pending('final');
    expect(tries).toBe(3);
    const writer = app.orca.repo.agents(P).at(-1)!;
    expect(writer).toMatchObject({ name: 'Teknik Yazar', managerId: at('yazilim-y') });
    expect(view().orgSeq).toBeGreaterThan(0);
  });
});

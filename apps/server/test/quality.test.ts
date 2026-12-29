import { agentState } from '@orca/shared';
import { describe, expect, it } from 'vitest';
import { agentRecord } from '../src/org/agent-files.ts';
import { finding, save, setupQuality, single, taskOf, works } from './quality-harness.ts';
import { answer, app, at, count, create, git, nameOf, ok, on, pending, plan, read, requests, setup, task, view, write } from './team-harness.ts';

setup();
setupQuality();

describe('kalite döngüsü', () => {
  it('KABUL: bilerek eklenen hata yakalanır, doğru departmana döner ve düzeltilir', async () => {
    save();
    on['work:backend'] = (r) => { write(r, 'server/api.txt', works('backend').length === 1 ? 'HATA\n' : 'api\n'); return ok('API'); };
    on.triage = () => ({ fixes: [{ taskId: taskOf('backend'), description: 'api.txt bozuk' }] });
    await create();
    await answer('plan');
    const final = await pending('final');

    expect(count('triage', 'kalite-y')).toBe(1);
    expect(requests.find((r) => r.purpose === 'triage')).toMatchObject({ access: 'read' });
    expect(requests.find((r) => r.purpose === 'triage')!.prompt).toContain('Hatalı dosya');
    expect([works('backend').length, works('frontend').length]).toEqual([2, 1]);
    expect(works('backend')[1]!.prompt).toContain('api.txt bozuk');
    expect(works('backend')[1]!.prompt).toContain('Hatalı dosya');
    const back = view().handoffs.filter((h) => h.kind === 'revise').map((h) => `${nameOf(h.fromAgentId)}>${nameOf(h.toAgentId)}`);
    expect(back).toEqual(['kalite-y>yazilim-y', 'yazilim-y>backend']);
    // Kontrol geçmeden inceleyici çalışmaz.
    expect(count('quality')).toBe(2);
    expect(requests.findIndex((r) => r.purpose === 'quality')).toBeGreaterThan(requests.indexOf(works('backend')[1]!));
    expect(view().quality).toMatchObject({ round: 2, result: 'passed', checks: [{ status: 'passed', exitCode: 0 }] });
    expect(final.detail).toContain('Kalite denetimi geçti.');
    await answer('final');
    expect(read('server/api.txt')).toBe('api\n');
    expect(git('worktree', 'list').split('\n')).toHaveLength(1);
  });

  it('KABUL: üç düzeltme turu yetmezse karar kullanıcıya gelir', async () => {
    save();
    on['work:backend'] = (r) => { write(r, 'server/api.txt', `HATA ${works('backend').length}\n`); return ok('API'); };
    on.triage = () => ({ fixes: [{ taskId: taskOf('backend'), description: 'bozuk' }] });
    const id = await create();
    await answer('plan');
    const escalation = await pending('escalation', 15_000);
    expect(escalation.title).toContain('3 düzeltme turu');
    expect(works('backend')).toHaveLength(4);
    expect(view().quality).toMatchObject({ round: 4, result: 'failed' });

    // Yönlendirme yeni iş sayılır, sayaç baştan başlar.
    on['work:backend'] = (r) => { write(r, 'server/api.txt', 'api\n'); return ok('API'); };
    on['plan:orkestrator'] = () => plan([task('c', 'backend')]);
    app.orca.agentRuns.message(id, 'HATA sözcüğünü yazma');
    await answer('plan');
    expect((await pending('final')).detail).toContain('Kalite denetimi geçti.');
  });

  it('kabul edilen açık sorun raporda geçti görünmez', async () => {
    save();
    on['work:backend'] = (r) => { write(r, 'server/api.txt', 'HATA\n'); return ok('API'); };
    await single();
    await answer('escalation');
    const final = await pending('final');
    expect(final.detail).toContain('Kalite denetimi geçmedi');
    expect(final.detail).toContain('Testler: başarısız');
    expect(count('triage')).toBe(0);
    expect(works('backend')).toHaveLength(4);
  });

  it('inceleyicinin bulgusu düzeltmeye döner, sonraki turda yalnızca o bakar; küçük not döndürmez', async () => {
    save();
    on['quality:inceleyici'] = () => ({ findings: count('quality', 'inceleyici') === 1 ? [finding(taskOf('frontend'), { file: 'web/sayfa.txt' })] : [] });
    on['quality:test'] = () => ({ findings: [finding(taskOf('backend'), { severity: 'low', description: 'Küçük not' })] });
    on['work:frontend'] = (r) => { write(r, 'web/sayfa.txt', `sayfa ${works('frontend').length}\n`); return ok('Sayfa'); };
    await create();
    await answer('plan');
    const final = await pending('final');
    expect([count('quality', 'inceleyici'), count('quality', 'test')]).toEqual([2, 1]);
    // Kendi görevi olmayan inceleyici, denetimi bitince boşta görünmez ve kaydında yaptığı iş yazar.
    expect(agentState(view(), at('inceleyici'))).toMatchObject({ status: 'done', text: 'Kalite denetimi: Sorun bulunmadı.' });
    expect(agentRecord(app.orca.repo, at('inceleyici')).match(/\*\*Kalite denetimi\*\*/g)).toHaveLength(2);
    expect([works('backend').length, works('frontend').length]).toEqual([1, 2]);
    const second = requests.filter((r) => r.purpose === 'quality' && nameOf(r.agentId) === 'inceleyici')[1]!;
    expect(second.prompt).toContain('Yanıt yanlış');
    expect(second.prompt).toContain('bunları yineleme:\n- server/api.txt:1: Küçük not');
    expect(second.prompt).not.toContain(`git diff ${git('rev-parse', 'HEAD')} HEAD`);
    expect(view().quality).toMatchObject({ result: 'passed', findings: [{ severity: 'low', description: 'Küçük not' }] });
    expect(final.detail).toContain('1 küçük not');
  });

  it('olmayan göreve yazılan bulgu geri gönderilir', async () => {
    on['quality:inceleyici'] = () => ({ findings: count('quality', 'inceleyici') === 1 ? [finding('t99')] : [] });
    await single();
    await pending('final');
    expect(requests.filter((r) => r.purpose === 'quality')[1]!.prompt).toContain('Böyle bir görev yok: t99');
  });
});

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Checks } from '@orca/shared';
import { until } from './helpers.ts';
import { checks, commit, save, setupQuality, single, works } from './quality-harness.ts';
import { answer, app, boot, count, create, dir, nameOf, ok, on, P, pending, requests, setup, untilAborted, view, write } from './team-harness.ts';

setup();
setupQuality();

describe('kontroller', () => {
  it('önceden bozuk olan kontrol işi durdurmaz ama geçti sayılmaz', async () => {
    commit('eski.txt', 'HATA\n');
    save();
    await single();
    const final = await pending('final');
    expect(works('backend')).toHaveLength(1);
    expect(view().quality).toMatchObject({ result: 'incomplete', checks: [{ status: 'known' }] });
    expect(final.detail).toContain('iş başlamadan önce de başarısızdı');
    // Yeni hatayı ayırabilsin diye inceleyici iki çıktıyı da görür.
    const { prompt } = requests.find((r) => r.purpose === 'quality')!;
    expect(prompt.match(/Hatalı dosya/g)).toHaveLength(2);
  });

  it('işle birlikte eklenen betiğin hatası yeni sayılır', async () => {
    save({ setup: '', commands: [{ name: 'Testler', command: 'npm test' }] });
    on['work:backend'] = (r) => { write(r, 'package.json', JSON.stringify({ scripts: { test: 'node -e "process.exit(1)"' } })); return ok('b'); };
    await single();
    await pending('escalation');
    expect(view().quality?.checks[0]?.status).toBe('failed');
  });

  it('bulunan komutlar onay bekler; onaylanınca kaydedilir, reddedilirse yalnızca bu iş kontrolsüz sürer', async () => {
    commit('package.json', JSON.stringify({ scripts: { test: 'node kontrol.cjs', build: 'node -v' } }));
    await single();
    const first = await pending('checks');
    expect(first.detail).toBe('npm run test\nnpm run build');
    expect(() => app.orca.agentRuns.message(view().run!.id, 'x')).toThrow('komutlarını onayla');
    await answer('checks', 'rejected');
    expect((await pending('final')).detail).toContain('senin isteğinle çalıştırılmadı');
    expect(app.orca.repo.checks(P)).toBeNull();
    await answer('final', 'rejected');
    await single();
    await answer('checks');
    expect((await pending('final')).detail).toContain('Testler: geçti\nDerleme: geçti');
    expect(app.orca.repo.checks(P)?.commands).toHaveLength(2);
  });

  it('komut ve test yoksa rapor bunu söyler', async () => {
    await single();
    const { detail } = await pending('final');
    expect(detail).toContain('Yeni sorun bulunmadı ama denetim eksik.');
    expect(detail).toContain('Projede test yok.');
    expect(count('quality')).toBe(1);
  });

  it('hazırlık bir kez çalışır, ürettiği dosyalar işe karışmaz', async () => {
    save(checks(`node -e "require('fs').appendFileSync('../hazirlik.log','x');require('fs').writeFileSync('uretilen.txt','u')"`));
    on['work:backend'] = (r) => { write(r, 'server/api.txt', works('backend').length === 1 ? 'HATA\n' : 'api\n'); return ok('API'); };
    const id = await single();
    await pending('final');
    expect(readFileSync(join(dirname(dir.path), 'worktrees', 'hazirlik.log'), 'utf8')).toBe('x');
    expect((await app.orca.agentRuns.diff(id)).files.map((f) => f.path)).toEqual(['server/api.txt']);
  });

  it('kaydedilen komut API ile okunur, çok satırlı komut reddedilir', async () => {
    save();
    expect(await app.orca.agentRuns.checks(P)).toMatchObject({ saved: checks(), detected: { commands: [] } });
    expect(Checks.safeParse({ setup: '', commands: [{ name: 'a', command: 'a\nb' }] }).success).toBe(false);
  });
});

describe('kalitede kesinti', () => {
  const SLOW = "const fs=require('fs');fs.appendFileSync('../basladi.log','x');setTimeout(()=>{},60000)";
  const started = () => existsSync(join(dirname(dir.path), 'worktrees', 'basladi.log'));

  it('kontrol sırasında iptal komutu durdurur ve kopyayı siler', async () => {
    commit('kontrol.cjs', SLOW);
    save();
    const id = await single();
    await until(started);
    await app.orca.agentRuns.cancel(id);
    expect(view().run?.status).toBe('cancelled');
    expect(existsSync(join(dirname(dir.path), 'worktrees', `${id.slice(0, 8)}-kalite`))).toBe(false);
  });

  it('kontrol sırasında kapanan sunucu aynı adımdan sürer', async () => {
    commit('kontrol.cjs', `if(!require('fs').existsSync('../devam')){${SLOW}}`);
    save();
    const id = await single();
    await until(started);
    await app.close();
    mkdirSync(join(dirname(dir.path), 'worktrees', 'devam'));
    await boot();
    expect(view().run?.status).toBe('paused');
    await app.orca.agentRuns.resume(id);
    expect((await pending('final')).detail).toContain('Testler: geçti');
    expect(works('backend')).toHaveLength(1);
  });

  it('inceleme sırasında duraklatılan iş, biten incelemeyi yinelemez', async () => {
    save();
    let hang = true;
    on['quality:test'] = (r) => (hang ? untilAborted(r) : { findings: [] });
    const id = await create();
    await answer('plan');
    await until(() => count('quality', 'test') === 1 && view().handoffs.some((h) => h.kind === 'deliver' && nameOf(h.fromAgentId) === 'inceleyici'));
    await app.orca.agentRuns.pause(id);
    hang = false;
    await app.orca.agentRuns.resume(id);
    await pending('final');
    expect([count('quality', 'inceleyici'), count('quality', 'test')]).toEqual([1, 2]);
  });
});

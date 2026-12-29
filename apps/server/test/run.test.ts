import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyEvent, emptyRunView } from '@orca/shared';
import { DEMO_PROJECT, demoAgentId } from '../src/org/demo.ts';
import { finish, gate, start, tempDir, until, viewOf, type App } from './helpers.ts';

let app: App;
let dir: ReturnType<typeof tempDir>;
beforeEach(async () => {
  dir = tempDir();
  app = await start(dir.path);
});
afterEach(async () => {
  await app.close();
  dir.remove();
});

describe('yeni sayfa senaryosu', () => {
  it('baştan sona tamamlanır ve olaylar veritabanıyla aynı sonucu verir', async () => {
    const id = app.orca.runs.create(DEMO_PROJECT, 'Web siteme yeni bir sayfa ekle');
    const view = await finish(app, id);

    expect(view.run?.status).toBe('completed');
    const tasks = Object.values(view.tasks);
    expect(tasks).toHaveLength(12);
    expect(tasks.every((t) => t.status === 'done')).toBe(true);
    expect(app.orca.repo.openTasks(id)).toEqual([]);
    expect(tasks.every((t) => app.orca.repo.task(t.id)?.status === t.status)).toBe(true);
    expect(new Set(view.handoffs.map((h) => h.kind))).toEqual(new Set(['assign', 'deliver', 'revise']));
    for (const a of app.orca.repo.agents(DEMO_PROJECT)) expect(view.contexts[a.id]).toEqual(a.context);
  });

  it('her aktarımdan sonra bağlı görev vardır ve bağımlı görev erken başlamaz', async () => {
    const id = app.orca.runs.create(DEMO_PROJECT, 'Sayfa');
    await finish(app, id);
    let view = emptyRunView();
    for (const e of app.orca.repo.events(DEMO_PROJECT, 0)) {
      view = applyEvent(view, e);
      if (e.type === 'handoff.sent') expect(view.tasks[e.taskId!]).toBeDefined();
      if (e.type === 'task.status_changed' && e.payload.to === 'running') {
        for (const d of view.tasks[e.taskId!]!.dependsOn) expect(view.tasks[d]?.status).toBe('done');
      }
    }
  });

  it('izin reddedilince görev başka yolla sürer', async () => {
    const id = app.orca.runs.create(DEMO_PROJECT, 'Sayfa');
    const view = await finish(app, id, (kind) => (kind === 'permission' ? 'rejected' : 'approved'));
    expect(view.run?.status).toBe('completed');
    expect(view.log.some((l) => l.text.includes('İzin verilmedi'))).toBe(true);
  });

  it('plan reddedilince iş ve açık görevler iptal olur', async () => {
    const id = app.orca.runs.create(DEMO_PROJECT, 'Sayfa');
    const view = await finish(app, id, () => 'rejected');
    expect(view.run?.status).toBe('cancelled');
    expect(app.orca.repo.openTasks(id)).toEqual([]);
  });

  it('aynı projede ikinci iş açılmaz', () => {
    app.orca.runs.create(DEMO_PROJECT, 'Bir');
    expect(() => app.orca.runs.create(DEMO_PROJECT, 'İki')).toThrow('süren bir iş');
  });
});

describe('duraklatma ve yeniden açılış', () => {
  it('duraklatılan iş ilerlemez, sürdürülünce biter', async () => {
    await app.close();
    app = await start(dir.path, 20);
    const id = app.orca.runs.create(DEMO_PROJECT, 'Sayfa');
    app.orca.runs.message((await gate(app, 'clarification')) && id, 'Olsun');
    app.orca.runs.resolveApproval((await gate(app, 'plan')).approvalId, 'approved');
    await until(() => viewOf(app).run?.status === 'running');
    app.orca.runs.pause(id);
    const before = viewOf(app).lastSeq;
    await new Promise((r) => setTimeout(r, 250));
    expect(viewOf(app).lastSeq).toBe(before);
    app.orca.runs.resume(id);
    await until(() => viewOf(app).lastSeq > before + 1);
  });

  it('sunucu kapanınca iş duraklatılmış açılır ve kaldığı yerden sürer', async () => {
    await app.close();
    app = await start(dir.path, 20);
    const id = app.orca.runs.create(DEMO_PROJECT, 'Sayfa');
    await gate(app, 'clarification');
    app.orca.runs.message(id, 'Olsun');
    await app.close();
    app = await start(dir.path);
    expect(viewOf(app).run?.status).toBe('paused');
    app.orca.runs.resume(id);
    expect((await finish(app, id)).run?.status).toBe('completed');
  });

  it('onay beklerken kapanan sunucu onayı korur', async () => {
    const id = app.orca.runs.create(DEMO_PROJECT, 'Sayfa');
    await gate(app, 'clarification');
    await app.close();
    app = await start(dir.path);
    expect(viewOf(app).approvals).toHaveLength(1);
    expect((await finish(app, id)).run?.status).toBe('completed');
  });
});

describe('bağlam yönetimi', () => {
  const backend = demoAgentId('backend');

  it('ögeyi kapatır, kilitli ögeyi kapatmaz', () => {
    const { contexts } = app.orca;
    const c = contexts.update(backend, { items: [{ id: 'mcp:github', enabled: false }] });
    expect(c.items.find((i) => i.id === 'mcp:github')?.enabled).toBe(false);
    expect(() => contexts.update(backend, { items: [{ id: 'tools:Temel araçlar', enabled: false }] })).toThrow('kapatılamaz');
    expect(() => contexts.update(backend, { compactWindow: 900_000 })).toThrow('büyük olamaz');
  });

  it('eşik aşılınca sıkıştırır, kapalıysa sıkıştırmaz', () => {
    const { contexts, repo } = app.orca;
    contexts.update(backend, { compactWindow: 100_000 });
    contexts.addTurn(backend, 90_000, []);
    expect(repo.agent(backend)!.context.messageTokens).toBe(10_800);
    contexts.update(backend, { autoCompact: false });
    contexts.addTurn(backend, 90_000, []);
    expect(repo.agent(backend)!.context.messageTokens).toBe(100_800);
  });

  it('kullanılan ögeyi işaretler, kapalı ögeyi işaretlemez', () => {
    const { contexts, repo } = app.orca;
    contexts.update(backend, { items: [{ id: 'mcp:github', enabled: false }] });
    contexts.addTurn(backend, 10, ['memory:CLAUDE.md', 'mcp:github']);
    const uses = Object.fromEntries(repo.agent(backend)!.context.items.map((i) => [i.id, i.uses]));
    expect(uses).toMatchObject({ 'memory:CLAUDE.md': 1, 'mcp:github': 0 });
  });

  it('açık görevi olan ajanı temizlemez, işi bitince temizler', async () => {
    const id = app.orca.runs.create(DEMO_PROJECT, 'Sayfa');
    await gate(app, 'clarification');
    expect(() => app.orca.contexts.clear(demoAgentId('orkestrator'))).toThrow('açık görevi');
    app.orca.contexts.update(demoAgentId('uiux'), { autoClear: true });
    const view = await finish(app, id);
    expect(view.contexts[demoAgentId('uiux')]?.messageTokens).toBe(0);
    expect(view.contexts[backend]!.messageTokens).toBeGreaterThan(0);
    app.orca.contexts.clearFinished(DEMO_PROJECT);
    expect(app.orca.repo.agents(DEMO_PROJECT).every((a) => a.context.messageTokens === 0)).toBe(true);
  });
});

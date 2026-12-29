import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, setLang, type Lang } from '@orca/shared';
import { withInstructions } from '../src/prompts/specialist.ts';
import { localStep } from '../src/providers/fake/english.ts';
import { newPageScenario } from '../src/providers/fake/new-page.ts';
import { agentRecord } from '../src/org/agent-files.ts';
import { DEMO_PROJECT, demoAgentId } from '../src/org/demo.ts';
import { finish, PORT, start, tempDir, viewOf, type App } from './helpers.ts';

let app: App;
let dir: ReturnType<typeof tempDir>;
const host = `127.0.0.1:${PORT}`;
const headers = { host, origin: `http://${host}` };

const change = async (language: Lang) => {
  const { cookies } = await app.inject({ method: 'POST', url: '/api/session', headers });
  const res = await app.inject({
    method: 'PUT', url: '/api/settings', headers: { ...headers, cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; ') }, payload: { ...DEFAULT_SETTINGS, language },
  });
  expect(res.statusCode).toBe(204);
};
const names = () => app.orca.repo.agents(DEMO_PROJECT).map((a) => a.name);

beforeEach(async () => { dir = tempDir(); app = await start(dir.path); });
afterEach(async () => { setLang('tr'); await app.close(); dir.remove(); });

describe('dil ayarı', () => {
  it('hazır adları çevirir, kullanıcının verdiği adlara dokunmaz ve geri çevrilir', async () => {
    const { org, repo } = app.orca;
    const boss = demoAgentId('yazilim-y');
    const senior = org.createAgent({ projectId: DEMO_PROJECT, roleId: 'frontend', managerId: boss, level: 'senior' });
    const second = org.createAgent({ projectId: DEMO_PROJECT, roleId: 'frontend', managerId: boss, level: 'senior' });
    org.updateAgent(demoAgentId('backend'), { name: 'Ayşe' });
    const own = org.createDepartment({ projectId: DEMO_PROJECT, name: 'Yazılım', parentId: null });
    const before = names();

    await change('en');
    expect(names()).toEqual(expect.arrayContaining(['Orchestrator', 'Software Manager', 'Code Reviewer', 'Ayşe']));
    expect([senior, second].map((a) => repo.agent(a.id)!.name)).toEqual(['Senior Frontend', 'Senior Frontend 2']);
    expect(repo.departments(DEMO_PROJECT).filter((d) => d.id !== own.id).map((d) => d.name).sort()).toEqual(['Design', 'Quality', 'Software']);
    expect(repo.departments(DEMO_PROJECT).find((d) => d.id === own.id)!.name).toBe('Yazılım');
    expect(org.roles().find((r) => r.id === 'test')!.name).toBe('Test Engineer');
    expect(agentRecord(repo, demoAgentId('test'))).toContain('- Reports to: Quality Manager');
    expect(() => org.removeAgent(demoAgentId('orkestrator'))).toThrow('The orchestrator cannot be deleted');

    await change('tr');
    expect(names()).toEqual(before);
  });

  it('yeniden açılınca korunur', async () => {
    await change('en');
    await app.close();
    app = await start(dir.path);
    expect(app.orca.org.roles().find((r) => r.id === 'backend')!.name).toBe('Backend Developer');
  });

  it('ajana İngilizce yazması yalnızca İngilizcede söylenir', () => {
    const agent = app.orca.repo.agent(demoAgentId('test'))!;
    expect(withInstructions('x', agent)).toBe('x');
    setLang('en');
    expect(withInstructions('x', { ...agent, instructions: 'Kısa yaz' })).toMatch(/in English[\s\S]*Kısa yaz$/);
  });

  it('simülasyon baştan sona İngilizce ilerler', async () => {
    setLang('en');
    for (const step of newPageScenario) {
      if (step.do !== 'file') expect(JSON.stringify(localStep(step))).not.toMatch(/[ğüşıöçĞÜŞİÖÇ]/);
    }
    const view = await finish(app, app.orca.runs.create(DEMO_PROJECT, 'Add a contact page'));
    expect(view.run!.status).toBe('completed');
    expect(viewOf(app).messages.map((m) => m.content).join('\n')).toContain('The simulation is complete.');
  });
});

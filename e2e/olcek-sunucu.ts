import { randomUUID } from 'node:crypto';
import type { Agent } from '@orca/shared';
import { buildApp } from '../apps/server/src/api/app.ts';
import { loadConfig } from '../apps/server/src/config.ts';
import { memorySecrets } from '../apps/server/src/connections/secrets.ts';
import { seedTeam } from '../apps/server/src/org/demo.ts';

/** 50 ajanlı bir ekip kurar ve iş bitene kadar her iki saniyede 20 aktarım gönderir. */
const config = loadConfig();
const app = await buildApp({ ...config, seed: seedTeam, secrets: memorySecrets(), ports: [config.port] });
const { repo, bus } = app.orca;
const project = repo.projects()[0]!;
const workers: Agent[] = [];
repo.agents(project.id).filter((a) => a.kind === 'manager').forEach((manager, m) => {
  for (let i = 0; i < (m === 0 ? 15 : 13); i++) {
    // Her dört ajandan biri lider olur, ötekiler onun altında çalışır.
    const lead = i % 4 ? workers.at(-(i % 4)) : undefined;
    const agent: Agent = { ...manager, id: `${manager.id}-${i}`, kind: 'specialist', icon: 'window', tier: 'balanced', managerId: (lead ?? manager).id, name: `Geliştirici ${m + 1}.${i + 1}` };
    repo.insertAgent(project.id, agent, 100 + workers.length);
    workers.push(agent);
  }
});
const total = repo.agents(project.id).length;
if (total < 50) throw new Error(`Yalnızca ${total} ajan var`);

const runId = randomUUID();
repo.insertRun(runId, project.id, 'Ölçek denemesi', 1);
const scope = { projectId: project.id, runId };
bus.transaction(() => {
  bus.emit('run.created', scope, { request: 'Ölçek denemesi', simulated: false });
  bus.emit('run.status_changed', scope, { from: 'draft', to: 'running' });
});
let wave = 0;
const timer = setInterval(() => {
  const at = wave++;
  bus.transaction(() => {
    for (let i = 0; i < 20; i++) {
      const a = workers[(at * 7 + i) % workers.length]!;
      bus.emit('session.activity', { ...scope, agentId: a.id }, { text: `Adım ${at}: dosya düzenleniyor` });
      bus.emit('handoff.sent', { ...scope, agentId: a.id }, { kind: at % 2 ? 'deliver' : 'assign', fromAgentId: at % 2 ? a.id : a.managerId!, toAgentId: at % 2 ? a.managerId! : a.id, title: `Aktarım ${at}`, summary: 'Ölçüm', artifacts: [] });
    }
  });
  if (at === 60) {
    clearInterval(timer);
    repo.setRunStatus(runId, 'completed');
    bus.emit('run.status_changed', scope, { from: 'running', to: 'completed' });
  }
}, 2000);
await app.listen({ host: '127.0.0.1', port: config.port });

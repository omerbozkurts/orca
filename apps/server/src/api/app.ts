import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { z } from 'zod';
import {
  AgentModel, TestConnectionBody, ApplyTemplateBody, ApprovalBody, Checks, ContextPatch, CreateAgentBody, CreateConnectionBody, CreateDepartmentBody,
  CreateRoleBody, CreateRunBody, DEFAULT_WIP, LaunchBody, MessageBody, OpenProjectBody, SetupGitBody, SaveTemplateBody, Settings, UpdateAgentBody, UpdateDepartmentBody, UpdateProjectBody, UpdateRoleBody,
  UpdateConnectionBody, type AgentRecord, type Connection, type FileChange, type OrcaEvent, type Project, type RunHistory, type ServerMessage, type Workspace, lang, setLang, tx,
} from '@orca/shared';
import type { SecretStore } from '../connections/secrets.ts';
import { ConnectionService, type LoginTools } from '../connections/service.ts';
import { openDatabase } from '../db/database.ts';
import { Repository } from '../db/repository.ts';
import { AgentRunService, type AgentRunOptions } from '../engine/agent-run-service.ts';
import { ContextService } from '../engine/context-service.ts';
import { RunService } from '../engine/run-service.ts';
import { AppError, conflict, notFound } from '../errors.ts';
import { EventBus } from '../events/bus.ts';
import { listDirectories, listFiles, projectRoot, readFile } from '../files/project-files.ts';
import { WatcherPool } from '../files/watcher.ts';
import { Launcher } from '../launch/launcher.ts';
import { agentId, DEMO_PROJECT, seedDemo, seedOrchestrator, writeSampleFile } from '../org/demo.ts';
import { AgentFiles } from '../org/agent-files.ts';
import { castOf } from '../org/tree.ts';
import { OrgService } from '../org/service.ts';
import { newPageScenario, SCENARIO_VERSION } from '../providers/fake/new-page.ts';
import { apiAdapter } from '../providers/api/adapter.ts';
import { claudeAdapter } from '../providers/claude/adapter.ts';
import { codexAdapter } from '../providers/codex/adapter.ts';
import { copilotAdapter } from '../providers/copilot/adapter.ts';
import { copilotRuntime } from '../providers/copilot/client.ts';
import { gitState } from '../git/git.ts';
import { installGuard } from '../security/guard.ts';

interface Services { org: OrgService; connections: ConnectionService; repo: Repository; bus: EventBus; contexts: ContextService; runs: RunService; agentRuns: AgentRunService }
declare module 'fastify' {
  interface FastifyInstance { orca: Services }
}

export interface AppOptions { dbPath: string; samplePath: string; secrets: SecretStore; ports: number[]; fakeSpeed: number; logger?: boolean; worktrees: string; adapters?: AgentRunOptions['adapters']; retryDelays?: number[]; checkTimeout?: number; silenceMs?: number; modelsOf?: AgentRunOptions['modelsOf'];
  /** Testteki sahte giriş araçları. */
  tools?: Partial<LoginTools>;
  /** Yeni projenin başlangıç ekibi. Varsayılan yalnızca orkestratördür, testler hazır ekip verebilir. */
  seed?: (repo: Repository, projectId: string) => void }

const webDist = fileURLToPath(new URL('../../../web/dist', import.meta.url));
const IdParams = z.object({ id: z.string() });
const PathQuery = z.object({ path: z.string().max(2000).default('') });
const EventQuery = z.object({ projectId: z.string(), afterSeq: z.coerce.number().int().nonnegative() });

export async function buildApp(options: AppOptions) {
  const app = Fastify({ logger: options.logger ? { level: 'warn' } : false });
  const db = openDatabase(options.dbPath);
  const repo = new Repository(db);
  const bus = new EventBus(repo);
  const contexts = new ContextService(repo, bus);
  const runs = new RunService(repo, bus, contexts, {
    scenario: newPageScenario, scenarioVersion: SCENARIO_VERSION, speed: options.fakeSpeed, agentId, writeFile: writeSampleFile,
    onError: (error) => app.log.error(error),
  });
  const copilot = options.tools?.copilot ?? copilotRuntime(join(dirname(options.worktrees), 'copilot'));
  const connections = new ConnectionService(repo, options.secrets, { ...options.tools, copilot });
  const codex = codexAdapter(options.tools?.codex);
  const api = apiAdapter({ directory: join(dirname(options.worktrees), 'sohbetler') });
  // Sahte ajanlı testlerde gerçek araçlara sorulmaz.
  const modelsOf = options.modelsOf ?? (options.adapters ? undefined : (c: Connection) => connections.models(c.id));
  const agentRuns = new AgentRunService(repo, bus, contexts, {
    adapters: options.adapters ?? { 'claude-code': claudeAdapter, anthropic: claudeAdapter, codex, openai: codex, copilot: copilotAdapter(copilot), gemini: api, compatible: api },
    worktrees: options.worktrees, targetOf: (c) => connections.target(c), ...(modelsOf && { modelsOf }),
    onError: (error) => app.log.error(error), ...(options.retryDelays && { retryDelays: options.retryDelays }),
    ...(options.checkTimeout && { checkTimeout: options.checkTimeout }), ...(options.silenceMs && { silenceMs: options.silenceMs }),
  });
  const org = new OrgService(repo, bus);
  const files = new AgentFiles(repo, bus, join(dirname(options.worktrees), 'ajanlar'), (error) => app.log.error(error));
  const watchers = new WatcherPool();
  const launcher = new Launcher(repo);
  app.decorate('orca', { org, connections, repo, bus, contexts, runs, agentRuns });
  setLang(repo.settings().language);
  seedDemo(repo, bus, options.samplePath);
  runs.recover();
  agentRuns.recover();

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof AppError) return reply.code(error.status).send({ error: error.message, ...(error.code && { code: error.code }) });
    if (error instanceof z.ZodError) return reply.code(400).send({ error: z.prettifyError(error) });
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(error);
    return reply.code(status).send({ error: status >= 500 ? tx('Beklenmeyen sunucu hatası', 'Unexpected server error') : (error as Error).message });
  });

  installGuard(app, options.ports);
  await app.register(websocket);
  const id = (params: unknown) => IdParams.parse(params).id;

  const projectOf = (params: unknown) => {
    const project = repo.project(id(params));
    if (!project) throw notFound('Proje');
    return project;
  };

  const shown = (p: Project): Project => (p.id === DEMO_PROJECT ? { ...p, name: tx(p.name, 'my-website (sample)') } : p);

  app.get('/api/projects', () => repo.projects().map(shown));
  app.post('/api/projects', async (req) => {
    const path = await projectRoot(OpenProjectBody.parse(req.body).path);
    return bus.transaction(() => {
      let project = repo.projects().find((p) => p.path.toLocaleLowerCase('en') === path.toLocaleLowerCase('en'));
      if (!project) {
        project = { id: randomUUID(), name: basename(path), path, open: true, sample: false, autoTeam: false, budgetUsd: null, method: 'free', wipLimit: DEFAULT_WIP };
        repo.insertProject(project);
        (options.seed ?? seedOrchestrator)(repo, project.id);
      }
      repo.setProjectOpen(project.id, true);
      return repo.project(project.id);
    });
  });
  /** Yalnızca sekmeyi kapatır. Proje klasörü, işler ve ayarlar kalır. */
  app.post('/api/projects/:id/close', async (req, reply) => {
    const project = projectOf(req.params);
    if (repo.openRun(project.id)) throw conflict(tx('Bu projede süren bir iş var. Önce işi bitir veya iptal et.', 'This project has a run in progress. Finish or cancel it first.'));
    repo.setProjectOpen(project.id, false);
    watchers.close(project.id);
    await launcher.stop(project.id);
    return reply.code(204).send();
  });
  const viewRoot = (params: unknown) => {
    const project = projectOf(params);
    return agentRuns.viewRoot(project.id) ?? project.path;
  };
  app.get('/api/projects/:id/git', (req) => gitState(projectOf(req.params).path));
  app.post('/api/projects/:id/git', async (req, reply) => {
    await agentRuns.setupGit(projectOf(req.params).id, SetupGitBody.parse(req.body).place);
    return reply.code(204).send();
  });
  app.get('/api/projects/:id/files', (req) => listFiles(viewRoot(req.params), PathQuery.parse(req.query).path));
  app.get('/api/projects/:id/file', (req) => readFile(viewRoot(req.params), PathQuery.parse(req.query).path));
  app.get('/api/projects/:id/checks', (req) => agentRuns.checks(projectOf(req.params).id));
  app.put('/api/projects/:id/checks', (req, reply) => {
    const project = projectOf(req.params);
    if (project.sample) throw conflict(tx('Örnek projede kontrol çalıştırılmaz', 'Checks do not run in the sample project'));
    agentRuns.saveChecks(project.id, Checks.parse(req.body));
    return reply.code(204).send();
  });
  const launchable = (params: unknown) => {
    const project = projectOf(params);
    if (project.sample) throw conflict(tx('Örnek proje çalıştırılmaz', 'The sample project cannot be run'));
    return project.id;
  };
  app.get('/api/projects/:id/launch', (req) => launcher.state(launchable(req.params)));
  app.post('/api/projects/:id/launch', async (req) => {
    const project = launchable(req.params);
    await launcher.start(project, LaunchBody.parse(req.body).command);
    return launcher.state(project);
  });
  app.delete('/api/projects/:id/launch', async (req) => {
    const project = launchable(req.params);
    await launcher.stop(project);
    return launcher.state(project);
  });
  app.get('/api/settings', () => repo.settings());
  app.put('/api/settings', (req, reply) => {
    const settings = Settings.parse(req.body);
    const before = lang();
    setLang(settings.language);
    agentRuns.saveSettings(settings);
    org.rename(before, settings.language);
    return reply.code(204).send();
  });
  app.get('/api/projects/:id/runs', (req) => repo.runSummaries(projectOf(req.params).id));
  app.get('/api/runs/:id/history', (req): RunHistory => {
    const run = repo.run(id(req.params));
    if (!run) throw notFound('İş');
    const events = repo.runEvents(run.id);
    return { summary: repo.runSummary(run.id)!, events, agents: castOf(repo, run.projectId, events), departments: repo.departments(run.projectId) };
  });
  app.get('/api/fs/directories', (req) => listDirectories(PathQuery.parse(req.query).path || undefined));

  app.get('/api/connections', () => repo.connections());
  app.post('/api/connections', async (req, reply) => reply.code(201).send(await connections.create(CreateConnectionBody.parse(req.body))));
  app.patch('/api/connections/:id', (req, reply) => {
    connections.update(id(req.params), UpdateConnectionBody.parse(req.body));
    return reply.code(204).send();
  });
  app.delete('/api/connections/:id', async (req, reply) => {
    await connections.remove(id(req.params));
    return reply.code(204).send();
  });
  app.get('/api/connections/:id/models', (req) => connections.models(id(req.params)));
  app.get('/api/connections/:id/login', (req) => connections.login(id(req.params)).status());
  app.post('/api/connections/:id/login', (req) => connections.login(id(req.params)).start());
  app.delete('/api/connections/:id/login', async (req, reply) => {
    await connections.login(id(req.params)).cancel();
    return reply.code(204).send();
  });
  app.post('/api/connections/:id/test', (req) => connections.test(id(req.params), TestConnectionBody.parse(req.body).model));
  app.put('/api/agents/:id/model', (req, reply) => {
    org.setModel(id(req.params), AgentModel.parse(req.body));
    return reply.code(204).send();
  });
  app.get('/api/projects/:id/org', (req): Workspace => {
    const project = projectOf(req.params);
    return {
      project: shown(project), departments: repo.departments(project.id), agents: repo.agents(project.id),
      afterSeq: repo.replayStart(project.id),
    };
  });
  app.patch('/api/projects/:id', (req, reply) => {
    org.updateProject(id(req.params), UpdateProjectBody.parse(req.body));
    agentRuns.refresh(id(req.params));
    return reply.code(204).send();
  });
  app.post('/api/projects/:id/template', (req, reply) => {
    org.applyTemplate(id(req.params), ApplyTemplateBody.parse(req.body).templateId);
    return reply.code(204).send();
  });
  app.post('/api/departments', (req, reply) => reply.code(201).send(org.createDepartment(CreateDepartmentBody.parse(req.body))));
  app.patch('/api/departments/:id', (req, reply) => {
    org.updateDepartment(id(req.params), UpdateDepartmentBody.parse(req.body));
    return reply.code(204).send();
  });
  app.delete('/api/departments/:id', (req, reply) => {
    org.removeDepartment(id(req.params));
    return reply.code(204).send();
  });
  app.post('/api/agents', (req, reply) => reply.code(201).send(org.createAgent(CreateAgentBody.parse(req.body))));
  app.patch('/api/agents/:id', (req, reply) => {
    org.updateAgent(id(req.params), UpdateAgentBody.parse(req.body));
    return reply.code(204).send();
  });
  app.delete('/api/agents/:id', (req, reply) => {
    org.removeAgent(id(req.params));
    return reply.code(204).send();
  });
  app.get('/api/roles', () => org.roles());
  app.post('/api/roles', (req, reply) => reply.code(201).send(org.createRole(CreateRoleBody.parse(req.body))));
  app.patch('/api/roles/:id', (req, reply) => {
    org.updateRole(id(req.params), UpdateRoleBody.parse(req.body));
    return reply.code(204).send();
  });
  app.delete('/api/roles/:id', (req, reply) => {
    org.removeRole(id(req.params));
    return reply.code(204).send();
  });
  app.get('/api/templates', () => org.templates());
  app.post('/api/templates', (req, reply) => {
    const { projectId, name } = SaveTemplateBody.parse(req.body);
    return reply.code(201).send(org.saveTemplate(projectId, name));
  });
  app.delete('/api/templates/:id', (req, reply) => {
    org.removeTemplate(id(req.params));
    return reply.code(204).send();
  });
  app.post('/api/projects/:id/runs', async (req, reply) => {
    const { request, agentId: worker, allowDirty } = CreateRunBody.parse(req.body);
    const project = projectOf(req.params);
    const runId = project.sample ? runs.create(project.id, request) : await agentRuns.create(project.id, request, worker, allowDirty);
    return reply.code(201).send({ id: runId });
  });
  app.post('/api/projects/:id/context/clear-finished', (req, reply) => {
    contexts.clearFinished(id(req.params));
    return reply.code(204).send();
  });
  const serviceOf = (runId: string) => (repo.run(runId)?.mode === 'agent' ? agentRuns : runs);
  app.get('/api/runs/:id/diff', (req) => agentRuns.diff(id(req.params)));
  for (const action of ['pause', 'resume', 'cancel'] as const) {
    app.post(`/api/runs/:id/${action}`, async (req, reply) => {
      await serviceOf(id(req.params))[action](id(req.params));
      return reply.code(204).send();
    });
  }
  app.post('/api/runs/:id/messages', (req, reply) => {
    serviceOf(id(req.params)).message(id(req.params), MessageBody.parse(req.body).content);
    return reply.code(204).send();
  });
  app.post('/api/approvals/:id', async (req, reply) => {
    const approval = repo.approval(id(req.params));
    if (!approval) throw notFound('Onay isteği');
    const { decision, tiers } = ApprovalBody.parse(req.body);
    await serviceOf(approval.runId).resolveApproval(approval.id, decision, tiers);
    return reply.code(204).send();
  });
  app.get('/api/agents/:id/record', (req): AgentRecord => {
    const agent = id(req.params);
    if (!repo.agent(agent)) throw notFound('Ajan');
    return files.read(agent);
  });
  app.patch('/api/agents/:id/context', (req) => contexts.update(id(req.params), ContextPatch.parse(req.body)));
  app.post('/api/agents/:id/context/compact', (req) => contexts.compact(id(req.params)));
  app.post('/api/agents/:id/context/clear', (req) => contexts.clear(id(req.params)));

  app.get('/api/events', { websocket: true }, (socket, req) => {
    const query = EventQuery.safeParse(req.query);
    if (!query.success) return socket.close(1008, tx('Geçersiz istek', 'Invalid request'));
    const { projectId, afterSeq } = query.data;
    const project = repo.project(projectId);
    if (!project) return socket.close(1008, tx('Proje bulunamadı', 'Project not found'));
    const send = (message: ServerMessage) => socket.send(JSON.stringify(message));
    // Kayıt okuma ve abonelik aynı döngü adımında yapılır, arada olay kaçmaz.
    const backlog = repo.events(projectId, afterSeq);
    send({ type: 'hello', lastSeq: backlog.at(-1)?.seq ?? afterSeq });
    for (const event of backlog) send({ type: 'event', event });
    const unsubscribe = bus.subscribe((event: OrcaEvent) => {
      if (event.projectId === projectId) send({ type: 'event', event });
    });
    const watcher = watchers.open(projectId, project.path);
    const sendFiles = (changes: FileChange[]) => send({ type: 'files', changes });
    sendFiles([...watcher.changes.values()]);
    watcher.listeners.add(sendFiles);
    const stop = () => {
      unsubscribe();
      watcher.listeners.delete(sendFiles);
    };
    socket.on('close', stop);
    socket.on('error', stop);
  });

  if (existsSync(webDist)) await app.register(fastifyStatic, { root: webDist });

  app.addHook('preClose', async () => { runs.stop(); watchers.closeAll(); await launcher.stopAll(); await connections.stop(); await agentRuns.stop(); files.close(); });
  app.addHook('onClose', () => { db.close(); });
  return app;
}

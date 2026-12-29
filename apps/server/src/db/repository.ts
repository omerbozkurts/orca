import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import {
  AgentContext, CLOCK_EVENTS, DEFAULT_SETTINGS, TERMINAL_RUN, TERMINAL_TASK, applyEvent, emptyRunView, parsePayload,
  type Agent, type ApprovalDecision, type ApprovalKind, type ArtifactRef, type CheckResult, type Checks, type Connection, type Department,
  type EventType, type Finding, type Method, type OrcaEvent, type Project, type QualityReport, type Role, type RunStatus, type RunSummary, type Settings, type TaskStatus, type Tier,
} from '@orca/shared';

export interface RunRow {
  id: string; projectId: string; request: string; status: RunStatus;
  pausedFrom: RunStatus | null; cursor: number; scenarioVersion: number;
  mode: 'fake' | 'agent'; baseCommit: string | null; baseBranch: string | null; worktree: string | null;
  quality: QualityState | null;
}
/** Kalitenin kaldığı yer. Duraklatma ve yeniden başlatma buradan sürer. */
export interface QualityState {
  step: 'checks' | 'triage' | 'review' | 'final';
  /** Başlatılan düzeltme turu. */
  round: number;
  /** İş dalında denetlenen commit. */
  commit: string;
  skipped: boolean;
  /** Kullanıcının onayına sunulan komutlar. */
  proposal: Checks | null;
  /** Hazırlık komutunun son çalıştığı bağımlılık dosyaları. */
  prepared: string | null;
  /** Komutun işin başladığı commit'teki hata çıktısı. Orada geçtiyse veya yoksa null. */
  baseline: Record<string, string | null>;
  checks: CheckResult[];
  /** Bu turda bakacak ajanlar ve sonuçları. */
  reviewers: string[];
  reviews: Record<string, Finding[]>;
  /** Sonraki turda yalnızca bulgu yazanlar bakar. Boşsa hepsi. */
  again: string[] | null;
  reviewedCommit: string | null;
  open: Finding[];
  notes: Finding[];
  report: QualityReport | null;
}
export interface TaskPacket {
  title: string; goal: string; context: string; acceptanceCriteria: string[]; fileScope: string[]; dependsOn: string[]; complexity: number;
  sprint?: number | undefined;
  /** Kalite düzeltmesiyse bulguyu gönderen ajan. */
  fix?: string;
  /** Orkestratörün veya yöneticinin seçtiği seviye. */
  tier?: Tier | undefined; tierReason?: string | undefined; risky?: boolean | undefined;
  /** Kullanıcının plan onayında seçtiği seviye. */
  userTier?: Tier | undefined;
  /** Görev başarısız olunca yöneticinin çıkardığı seviye. */
  raised?: Tier | undefined;
}
export interface TaskRow {
  id: string; runId: string; agentId: string; parentId: string | null; status: TaskStatus; packet: TaskPacket;
  worktree: string | null; revisions: number; prompt: string | null; interrupted: boolean; accepted: boolean;
  output: TaskOutput | null;
}
/** `over`: görevin işi bitmiş veya iptal edilmiş. */
export type AgentTask = TaskRow & { over: boolean };
export interface TaskOutput { summary: string; status?: 'completed' | 'blocked'; openIssues?: string[]; baseCommit?: string; plan?: unknown;
  /** Kıdemli ajan bu görevi kendi yapmak yerine ekibine böldü. */
  lead?: boolean;
  /** Keşif aşaması bitti, sıradaki plan yapım planıdır. */
  discovered?: boolean;
  /** Son başarısızlığın nedeni, başarısız olan istem ve yöneticinin kaç kez yeniden başlattığı. */
  failure?: string | undefined; ask?: string | undefined; rescues?: number;
  /** Hazırlık komutundan önceki izlenmeyen dosyalar ve komutun ürettikleri. Üretilenler teslime girmez. */
  prepared?: { before: string[]; artifacts: string[]; done: boolean };
}
type TaskPatch = Partial<Pick<TaskRow, 'packet' | 'worktree' | 'revisions' | 'prompt' | 'interrupted' | 'accepted' | 'output'>>;
export interface ApprovalRow { id: string; runId: string; taskId: string | null; kind: ApprovalKind; status: string }

type Row = Record<string, SQLInputValue>;
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(',');

/** SQL yalnızca bu dosyada bulunur. */
export class Repository {
  readonly #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  #get(sql: string, ...args: SQLInputValue[]) {
    return this.#db.prepare(sql).get(...args) as Row | undefined;
  }
  #all(sql: string, ...args: SQLInputValue[]) {
    return this.#db.prepare(sql).all(...args) as Row[];
  }
  #run(sql: string, ...args: SQLInputValue[]) {
    return this.#db.prepare(sql).run(...args);
  }

  exec(sql: 'BEGIN IMMEDIATE' | 'COMMIT' | 'ROLLBACK') {
    this.#db.exec(sql);
  }

  // Projeler ve organizasyon
  projects(): Project[] {
    return this.#all('SELECT * FROM projects ORDER BY opened_at IS NULL, opened_at, rowid').map((r) => this.#project(r));
  }
  #project(r: Row) {
    return { id: r.id, name: r.name, path: r.path ?? '', open: r.opened_at !== null, sample: r.sample === 1, autoTeam: r.auto_team === 1, budgetUsd: r.budget_usd, method: r.method, wipLimit: r.wip_limit } as Project;
  }
  project(id: string) {
    const r = this.#get('SELECT * FROM projects WHERE id = ?', id);
    return r && this.#project(r);
  }
  insertProject(p: Pick<Project, 'id' | 'name' | 'path' | 'sample'>) {
    this.#run('INSERT INTO projects (id, name, path, sample) VALUES (?, ?, ?, ?)', p.id, p.name, p.path, Number(p.sample));
  }
  setSampleProject(id: string, path: string) {
    this.#run('UPDATE projects SET path = ?, sample = 1 WHERE id = ?', path, id);
  }
  setAutoTeam(id: string, on: boolean) {
    this.#run('UPDATE projects SET auto_team = ? WHERE id = ?', Number(on), id);
  }
  setBudget(id: string, usd: number | null) {
    this.#run('UPDATE projects SET budget_usd = ? WHERE id = ?', usd, id);
  }
  setMethod(id: string, method: Method) {
    this.#run('UPDATE projects SET method = ? WHERE id = ?', method, id);
  }
  setWipLimit(id: string, limit: number) {
    this.#run('UPDATE projects SET wip_limit = ? WHERE id = ?', limit, id);
  }
  checks(projectId: string) {
    const value = this.#get('SELECT checks FROM projects WHERE id = ?', projectId)?.checks;
    return value ? JSON.parse(value as string) as Checks : null;
  }
  setChecks(projectId: string, checks: Checks) {
    this.#run('UPDATE projects SET checks = ? WHERE id = ?', JSON.stringify(checks), projectId);
  }
  launch(projectId: string) {
    return (this.#get('SELECT launch FROM projects WHERE id = ?', projectId)?.launch ?? null) as string | null;
  }
  setLaunch(projectId: string, command: string | null) {
    this.#run('UPDATE projects SET launch = ? WHERE id = ?', command, projectId);
  }
  settings(): Settings {
    const saved = this.#get(`SELECT value FROM settings WHERE key = 'sinirlar'`)?.value;
    return { ...DEFAULT_SETTINGS, ...(saved ? JSON.parse(saved as string) as Partial<Settings> : {}) };
  }
  setSettings(settings: Settings) {
    this.#run(`INSERT INTO settings VALUES ('sinirlar', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(settings));
  }
  setProjectOpen(id: string, open: boolean) {
    this.#run(open ? 'UPDATE projects SET opened_at = COALESCE(opened_at, ?) WHERE id = ?' : 'UPDATE projects SET opened_at = NULL WHERE id = ?',
      ...(open ? [new Date().toISOString(), id] : [id]));
  }

  // Bağlantılar
  connections(): Connection[] {
    return this.#all('SELECT * FROM connections ORDER BY rowid').map((r) => ({
      id: r.id, provider: r.provider, label: r.label, baseUrl: r.base_url, hasKey: r.has_key === 1, builtin: r.builtin === 1,
      format: 'openai', keyHeader: null, headerNames: [], tiers: {}, prices: {}, ...(JSON.parse(r.options as string) as object),
    }) as Connection);
  }
  connection(id: string) {
    return this.connections().find((c) => c.id === id);
  }
  insertConnection(c: Connection) {
    this.#run('INSERT INTO connections (id, provider, label, base_url, has_key, options) VALUES (?, ?, ?, ?, ?, ?)',
      c.id, c.provider, c.label, c.baseUrl, Number(c.hasKey),
      JSON.stringify({ format: c.format, keyHeader: c.keyHeader, headerNames: c.headerNames }));
  }
  updateConnection(id: string, patch: Partial<Pick<Connection, 'tiers' | 'prices'>>) {
    const { options } = this.#get('SELECT options FROM connections WHERE id = ?', id)!;
    this.#run('UPDATE connections SET options = ? WHERE id = ?', JSON.stringify({ ...JSON.parse(options as string) as object, ...patch }), id);
  }
  deleteConnection(id: string) {
    this.#run('UPDATE agents SET connection_id = NULL WHERE connection_id = ? AND archived_at IS NOT NULL', id);
    this.#run('DELETE FROM connections WHERE id = ? AND builtin = 0', id);
  }
  agentsUsing(connectionId: string) {
    return this.#all('SELECT name FROM agents WHERE connection_id = ? AND archived_at IS NULL', connectionId).map((r) => r.name as string);
  }

  departments(projectId: string): Department[] {
    return this.#all(
      'SELECT id, parent_id AS parentId, name, color FROM departments WHERE project_id = ? ORDER BY rowid', projectId,
    ) as unknown as Department[];
  }
  insertDepartment(projectId: string, d: Department) {
    this.#run('INSERT INTO departments (id, project_id, parent_id, name, color) VALUES (?, ?, ?, ?, ?)',
      d.id, projectId, d.parentId, d.name, d.color);
  }
  updateDepartment(d: Department) {
    this.#run('UPDATE departments SET name = ?, parent_id = ?, color = ? WHERE id = ?', d.name, d.parentId, d.color, d.id);
  }
  /** İçindekiler bir üst departmana geçer. Arşivdeki ajanlar da kapsanır. */
  deleteDepartment(d: Department) {
    this.#run('UPDATE departments SET parent_id = ? WHERE parent_id = ?', d.parentId, d.id);
    this.#run('UPDATE agents SET department_id = ? WHERE department_id = ?', d.parentId, d.id);
    this.#run('DELETE FROM departments WHERE id = ?', d.id);
  }
  projectOfDepartment(id: string) {
    return this.#get('SELECT project_id FROM departments WHERE id = ?', id)?.project_id as string | undefined;
  }

  customRoles(): Role[] {
    return this.#all('SELECT * FROM roles ORDER BY rowid').map((r) => ({ ...r, builtin: false }) as unknown as Role);
  }
  saveRole(r: Role) {
    this.#run(
      `INSERT INTO roles (id, name, icon, kind, tier, instructions, permission) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, icon = excluded.icon, kind = excluded.kind, tier = excluded.tier,
         instructions = excluded.instructions, permission = excluded.permission`,
      r.id, r.name, r.icon, r.kind, r.tier, r.instructions, r.permission);
  }
  deleteRole(id: string) {
    this.#run('DELETE FROM roles WHERE id = ?', id);
  }

  templates() {
    return this.#all('SELECT id, name, data, created_at FROM templates ORDER BY name').map((r) => ({
      id: r.id as string, name: r.name as string, data: JSON.parse(r.data as string) as unknown, createdAt: r.created_at as string,
    }));
  }
  insertTemplate(id: string, name: string, data: unknown) {
    this.#run('INSERT INTO templates (id, name, data, created_at) VALUES (?, ?, ?, ?)', id, name, JSON.stringify(data), new Date().toISOString());
  }
  deleteTemplate(id: string) {
    return this.#run('DELETE FROM templates WHERE id = ?', id).changes > 0;
  }

  #agent(r: Row): Agent {
    return {
      id: r.id, departmentId: r.department_id, managerId: r.manager_id, roleId: r.role_id, name: r.name, icon: r.icon,
      kind: r.kind, tier: r.tier, level: r.level, model: r.model, connectionId: r.connection_id,
      context: AgentContext.parse(JSON.parse(r.context as string)),
      instructions: r.instructions, permission: r.permission, locked: JSON.parse(r.locked_fields as string) as unknown,
    } as Agent;
  }
  agents(projectId: string): Agent[] {
    return this.#all('SELECT * FROM agents WHERE project_id = ? AND archived_at IS NULL ORDER BY position', projectId)
      .map((r) => this.#agent(r));
  }
  agent(id: string): (Agent & { projectId: string }) | undefined {
    const r = this.#get('SELECT * FROM agents WHERE id = ?', id);
    return r && { ...this.#agent(r), projectId: r.project_id as string };
  }
  insertAgent(projectId: string, a: Agent, position: number) {
    this.#run(
      `INSERT INTO agents (id, project_id, department_id, manager_id, name, icon, kind, tier, model, connection_id, context, position, role_id,
         instructions, permission, locked_fields, level)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      a.id, projectId, a.departmentId, a.managerId, a.name, a.icon, a.kind, a.tier, a.model, a.connectionId,
      JSON.stringify(a.context), position, a.roleId, a.instructions, a.permission, JSON.stringify(a.locked), a.level);
  }
  updateAgent(a: Agent) {
    this.#run(
      `UPDATE agents SET department_id = ?, manager_id = ?, name = ?, model = ?, connection_id = ?, instructions = ?, permission = ?, locked_fields = ?,
         tier = ?, level = ? WHERE id = ?`,
      a.departmentId, a.managerId, a.name, a.model, a.connectionId, a.instructions, a.permission, JSON.stringify(a.locked), a.tier, a.level, a.id);
  }
  archiveAgent(id: string) {
    this.#run('UPDATE agents SET archived_at = ? WHERE id = ?', new Date().toISOString(), id);
  }
  /** Yeni ajan en sona eklenir. Arşivdekiler de sayılır ki sıra çakışmasın. */
  nextPosition(projectId: string) {
    return this.#get('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM agents WHERE project_id = ?', projectId)!.n as number;
  }
  setContext(agentId: string, context: AgentContext) {
    this.#run('UPDATE agents SET context = ? WHERE id = ?', JSON.stringify(context), agentId);
  }

  // İşler
  #runRow(r: Row | undefined): RunRow | undefined {
    return r && {
      id: r.id, projectId: r.project_id, request: r.request, status: r.status,
      pausedFrom: r.paused_from, cursor: r.cursor, scenarioVersion: r.scenario_version,
      mode: r.mode, baseCommit: r.base_commit, baseBranch: r.base_branch, worktree: r.worktree,
      quality: r.quality ? JSON.parse(r.quality as string) as unknown : null,
    } as RunRow;
  }
  run(id: string) {
    return this.#runRow(this.#get('SELECT * FROM runs WHERE id = ?', id));
  }
  openRun(projectId: string) {
    return this.#runRow(this.#get(
      `SELECT * FROM runs WHERE project_id = ? AND status NOT IN (${list(TERMINAL_RUN)}) LIMIT 1`, projectId));
  }
  openRuns() {
    return this.#all(`SELECT * FROM runs WHERE status NOT IN (${list(TERMINAL_RUN)})`).map((r) => this.#runRow(r)!);
  }
  insertRun(id: string, projectId: string, request: string, scenarioVersion: number) {
    this.#run(`INSERT INTO runs (id, project_id, request, status, scenario_version, created_at) VALUES (?, ?, ?, 'draft', ?, ?)`,
      id, projectId, request, scenarioVersion, new Date().toISOString());
  }
  insertAgentRun(r: { id: string; projectId: string; request: string; baseCommit: string; baseBranch: string; worktree: string }) {
    this.#run(
      `INSERT INTO runs (id, project_id, request, status, mode, base_commit, base_branch, worktree, created_at)
       VALUES (?, ?, ?, 'draft', 'agent', ?, ?, ?, ?)`,
      r.id, r.projectId, r.request, r.baseCommit, r.baseBranch, r.worktree, new Date().toISOString());
  }
  #summaries(where: string, arg: string): RunSummary[] {
    return this.#all(
      `SELECT r.id, r.request, r.status, r.mode, r.created_at, r.cost_usd,
         (SELECT ts FROM events e WHERE e.run_id = r.id AND e.type = 'run.status_changed' ORDER BY seq DESC LIMIT 1) AS last_ts,
         (SELECT COALESCE(SUM(json_extract(payload, '$.inputTokens') + json_extract(payload, '$.outputTokens')), 0)
            FROM events e WHERE e.run_id = r.id AND e.type = 'session.usage') AS tokens,
         (SELECT COUNT(*) FROM tasks t WHERE t.run_id = r.id) AS total,
         (SELECT COUNT(*) FROM tasks t WHERE t.run_id = r.id AND t.status = 'done') AS done,
         (SELECT COUNT(*) FROM tasks t WHERE t.run_id = r.id AND t.status = 'failed') AS failed,
         (SELECT COUNT(DISTINCT agent_id) FROM tasks t WHERE t.run_id = r.id) AS agents
       FROM runs r WHERE ${where} ORDER BY r.created_at DESC`, arg,
    ).map((r) => ({
      id: r.id, request: r.request, status: r.status, simulated: r.mode === 'fake', createdAt: r.created_at,
      endedAt: TERMINAL_RUN.includes(r.status as RunStatus) ? r.last_ts : null,
      tasks: { total: r.total, done: r.done, failed: r.failed }, agents: r.agents, tokens: r.tokens, costUsd: r.cost_usd,
    }) as RunSummary);
  }
  runSummaries(projectId: string) {
    return this.#summaries('r.project_id = ?', projectId);
  }
  runSummary(id: string) {
    return this.#summaries('r.id = ?', id)[0];
  }
  /** Son tamamlanan gerçek işlerde görev başına düşen token, küçükten büyüğe. */
  tokensPerTask() {
    return this.#all(
      `SELECT SUM(json_extract(e.payload, '$.inputTokens') + json_extract(e.payload, '$.outputTokens'))
           / (SELECT COUNT(*) FROM tasks t WHERE t.run_id = r.id) AS tokens
       FROM (SELECT id FROM runs WHERE mode = 'agent' AND status = 'completed' ORDER BY created_at DESC LIMIT 20) r
       JOIN events e ON e.run_id = r.id AND e.type = 'session.usage' GROUP BY r.id ORDER BY tokens`).map((r) => r.tokens as number);
  }
  /** Son gerçek işlerde biten görevlerin karmaşıklık puanı başına çalışma süresi (ms), küçükten büyüğe. Bölünen görevler sayılmaz. */
  msPerPoint() {
    const runs = this.#all("SELECT id FROM runs WHERE mode = 'agent' ORDER BY created_at DESC LIMIT 10");
    return runs.flatMap(({ id }) => {
      const events = this.#all(`SELECT * FROM events WHERE run_id = ? AND type IN (${CLOCK_EVENTS.map(() => '?').join()}) ORDER BY seq`, id as string, ...CLOCK_EVENTS);
      const tasks = Object.values(events.map((r) => this.#event(r)).reduce(applyEvent, emptyRunView()).tasks);
      const split = new Set(tasks.map((t) => t.parentId));
      return tasks.filter((t) => t.status === 'done' && !split.has(t.id) && t.workedMs > 0).map((t) => t.workedMs / t.complexity);
    }).sort((a, b) => a - b);
  }
  setRunStatus(id: string, status: RunStatus, pausedFrom: RunStatus | null = null) {
    this.#run('UPDATE runs SET status = ?, paused_from = ? WHERE id = ?', status, pausedFrom, id);
  }
  setQuality(id: string, quality: QualityState) {
    this.#run('UPDATE runs SET quality = ? WHERE id = ?', JSON.stringify(quality), id);
  }
  setCursor(id: string, cursor: number) {
    this.#run('UPDATE runs SET cursor = ? WHERE id = ?', cursor, id);
  }

  // Görevler ve oturumlar
  #task(r: Row | undefined): TaskRow | undefined {
    return r && {
      id: r.id, runId: r.run_id, agentId: r.agent_id, parentId: r.parent_id, status: r.status,
      packet: { context: '', fileScope: [], acceptanceCriteria: [], dependsOn: [], ...(JSON.parse(r.packet as string) as object) },
      worktree: r.worktree, revisions: r.revisions, prompt: r.prompt, interrupted: r.interrupted === 1, accepted: r.accepted === 1,
      output: r.output === null ? null : JSON.parse(r.output as string) as unknown,
    } as unknown as TaskRow;
  }
  task(id: string) {
    return this.#task(this.#get('SELECT * FROM tasks WHERE id = ?', id));
  }
  tasks(runId: string) {
    return this.#all('SELECT * FROM tasks WHERE run_id = ? ORDER BY rowid', runId).map((r) => this.#task(r)!);
  }
  /** Ajanın bütün işlerdeki görevleri, eskiden yeniye. */
  agentTasks(agentId: string): AgentTask[] {
    return this.#all(`SELECT t.*, r.status IN (${list(TERMINAL_RUN)}) AS over FROM tasks t JOIN runs r ON r.id = t.run_id WHERE t.agent_id = ? ORDER BY t.rowid`, agentId)
      .map((r) => ({ ...this.#task(r)!, over: r.over === 1 }));
  }
  /** Ajanın kendi görevi dışında teslim ettiği denetimler, eskiden yeniye. */
  agentReviews(agentId: string) {
    return this.#all(
      `SELECT json_extract(e.payload, '$.title') AS title, json_extract(e.payload, '$.summary') AS summary, r.request
       FROM events e JOIN tasks t ON t.id = e.task_id JOIN runs r ON r.id = e.run_id
       WHERE e.agent_id = ? AND e.type = 'handoff.sent' AND json_extract(e.payload, '$.kind') = 'deliver' AND t.agent_id <> e.agent_id ORDER BY e.seq`, agentId)
      .map((r) => ({ title: r.title as string, summary: r.summary as string, request: r.request as string }));
  }
  updateTask(id: string, patch: TaskPatch) {
    for (const [key, value] of Object.entries(patch)) {
      this.#run(`UPDATE tasks SET ${key} = ? WHERE id = ?`,
        typeof value === 'boolean' ? Number(value) : value !== null && typeof value === 'object' ? JSON.stringify(value) : value, id);
    }
  }
  openTasks(runId: string) {
    return this.#all(`SELECT * FROM tasks WHERE run_id = ? AND status NOT IN (${list(TERMINAL_TASK)})`, runId)
      .map((r) => this.#task(r)!);
  }
  hasOpenTask(agentId: string) {
    return !!this.#get(
      `SELECT 1 FROM tasks WHERE agent_id = ? AND status NOT IN (${list(TERMINAL_TASK)}) LIMIT 1`, agentId);
  }
  insertTask(t: Pick<TaskRow, 'id' | 'runId' | 'agentId' | 'parentId'> & { packet: object; dependsOn: string[] }) {
    this.#run(`INSERT INTO tasks (id, run_id, parent_id, agent_id, packet, status) VALUES (?, ?, ?, ?, ?, 'pending')`,
      t.id, t.runId, t.parentId, t.agentId, JSON.stringify(t.packet));
    for (const d of t.dependsOn) this.#run('INSERT INTO task_dependencies VALUES (?, ?)', t.id, d);
  }
  setDependencies(task: TaskRow, dependsOn: string[]) {
    this.#run('DELETE FROM task_dependencies WHERE task_id = ?', task.id);
    for (const d of dependsOn) this.#run('INSERT INTO task_dependencies VALUES (?, ?)', task.id, d);
    this.updateTask(task.id, { packet: { ...task.packet, dependsOn } });
  }
  setTaskStatus(id: string, status: TaskStatus) {
    this.#run('UPDATE tasks SET status = ? WHERE id = ?', status, id);
  }
  insertSession(id: string, taskId: string, agentId: string, model: string) {
    this.#run(`INSERT INTO sessions (id, task_id, agent_id, model, status) VALUES (?, ?, ?, ?, 'running')`,
      id, taskId, agentId, model);
  }
  openSession(taskId: string) {
    return this.#get(`SELECT id, agent_id AS agentId FROM sessions WHERE task_id = ? AND status = 'running'`, taskId) as
      { id: string; agentId: string } | undefined;
  }
  setProviderRef(sessionId: string, ref: string) {
    this.#run('UPDATE sessions SET provider_ref = ? WHERE id = ?', ref, sessionId);
  }
  lastProviderRef(taskId: string) {
    return this.#get('SELECT provider_ref AS ref FROM sessions WHERE task_id = ? AND provider_ref IS NOT NULL ORDER BY rowid DESC LIMIT 1', taskId)
      ?.ref as string | undefined;
  }
  /** Görev temiz bir oturumla yeniden başlasın diye eski konuşmalar unutulur. */
  forgetProviderRefs(taskId: string) {
    this.#run('UPDATE sessions SET provider_ref = NULL WHERE task_id = ?', taskId);
  }
  addUsage(sessionId: string, input: number, output: number) {
    this.#run('UPDATE sessions SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ? WHERE id = ?',
      input, output, sessionId);
  }
  runCost(runId: string) {
    return this.#get('SELECT cost_usd AS cost FROM runs WHERE id = ?', runId)!.cost as number;
  }
  addCost(runId: string, usd: number) {
    this.#run('UPDATE runs SET cost_usd = cost_usd + ? WHERE id = ?', usd, runId);
  }
  endSession(id: string, status: 'completed' | 'cancelled' | 'failed') {
    this.#run('UPDATE sessions SET status = ? WHERE id = ?', status, id);
  }
  insertArtifact(taskId: string, a: ArtifactRef) {
    this.#run('INSERT INTO artifacts (id, task_id, kind, title) VALUES (?, ?, ?, ?)', a.id, taskId, a.kind, a.title);
  }

  // Onaylar ve mesajlar
  insertApproval(a: Omit<ApprovalRow, 'status'> & { title: string; detail: string }) {
    this.#run(`INSERT INTO approvals (id, run_id, task_id, kind, title, detail, status) VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
      a.id, a.runId, a.taskId, a.kind, a.title, a.detail);
  }
  approval(id: string) {
    return this.#get(
      'SELECT id, run_id AS runId, task_id AS taskId, kind, status FROM approvals WHERE id = ?', id,
    ) as unknown as ApprovalRow | undefined;
  }
  pendingApproval(runId: string) {
    return this.#get(
      `SELECT id, run_id AS runId, task_id AS taskId, kind, status FROM approvals WHERE run_id = ? AND status = 'pending'`,
      runId) as unknown as ApprovalRow | undefined;
  }
  pendingApprovals(runId: string) {
    return this.#all(
      `SELECT id, run_id AS runId, task_id AS taskId, kind, status FROM approvals WHERE run_id = ? AND status = 'pending'`,
      runId) as unknown as ApprovalRow[];
  }
  resolveApproval(id: string, decision: ApprovalDecision) {
    this.#run(`UPDATE approvals SET status = 'resolved', decision = ? WHERE id = ?`, decision, id);
  }
  insertMessage(id: string, runId: string, author: string, content: string, ts: string) {
    this.#run('INSERT INTO messages (id, run_id, author, content, ts) VALUES (?, ?, ?, ?, ?)', id, runId, author, content, ts);
  }

  // Olaylar
  insertEvent(e: Omit<OrcaEvent, 'seq'>): number {
    return Number(this.#run(
      'INSERT INTO events (id, project_id, run_id, agent_id, task_id, type, payload, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      e.id, e.projectId, e.runId, e.agentId, e.taskId, e.type, JSON.stringify(e.payload), e.ts,
    ).lastInsertRowid);
  }
  #event(r: Row) {
    return {
      seq: r.seq, id: r.id, projectId: r.project_id, runId: r.run_id, agentId: r.agent_id, taskId: r.task_id,
      ts: r.ts, type: r.type, payload: parsePayload(r.type as EventType, JSON.parse(r.payload as string)),
    } as OrcaEvent;
  }
  events(projectId: string, afterSeq: number): OrcaEvent[] {
    return this.#all('SELECT * FROM events WHERE project_id = ? AND seq > ? ORDER BY seq', projectId, afterSeq).map((r) => this.#event(r));
  }
  runEvents(runId: string): OrcaEvent[] {
    return this.#all('SELECT * FROM events WHERE run_id = ? ORDER BY seq', runId).map((r) => this.#event(r));
  }
  lastEventAt(runId: string) {
    return this.#get('SELECT ts FROM events WHERE run_id = ? ORDER BY seq DESC LIMIT 1', runId)?.ts as string | undefined;
  }
  /** Son işin başlangıcından bir önceki sıra; iş yoksa son sıra. */
  replayStart(projectId: string): number {
    const row = this.#get(
      `SELECT COALESCE(MAX(CASE WHEN type = 'run.created' THEN seq - 1 END), MAX(seq), 0) AS seq
       FROM events WHERE project_id = ?`, projectId);
    return Number(row?.seq ?? 0);
  }
}

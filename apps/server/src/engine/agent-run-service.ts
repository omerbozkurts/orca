import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import {
  canLead, isBlocking, isRunOver, isSubscription, isTaskOver, type Agent, type ApprovalDecision, type ApprovalKind, type CheckResult, type Checks, type Connection, type ConnectionProvider,
  type Finding, type GitPlace, type HandoffKind, LEVEL_TIER, MAX_DEPTH, type ModelOption, type PlanPreview, type ProjectChecks, type QualityReport, type Role, type RunDiff, type Settings, type Tier, tierModels, tx,
} from '@orca/shared';
import { z } from 'zod';
import { assign, ModelPool, fitting, type Need, type Supply } from '../connections/pool.ts';
import type { ApiTarget } from '../connections/http.ts';
import type { QualityState, Repository, RunRow, TaskOutput, TaskPacket, TaskRow } from '../db/repository.ts';
import { AppError, conflict, notFound } from '../errors.ts';
import type { EventBus } from '../events/bus.ts';
import { toPosix } from '../files/project-files.ts';
import {
  abortMerge, addTaskWorktree, addWorktree, branchOf, checkoutAt, cleanRun, commitAll, conflictMarkers, diff, finishMerge, gitInit, gitState,
  headOf, leaveHidden, linkHidden, manifestKey, mergeInto, mergeRun, modified, removeWorktree, restore, saveHidden, unmergedBranches, untracked, useHidden,
} from '../git/git.ts';
import { agentRecord } from '../org/agent-files.ts';
import { hire, newAgent } from '../org/demo.ts';
import { builtinRoles, DISCOVERY_ROLES } from '../org/roles.ts';
import { RANK } from '../org/tiers.ts';
import { depthOf } from '../org/tree.ts';
import { failureText, findingText, fixText, qualityPrompt, qualityText, triagePrompt, triageText } from '../prompts/quality.ts';
import { specialistPrompt, withInstructions } from '../prompts/specialist.ts';
import {
  againText, buildPrompt, managerPrompt, mergerPrompt, mergeText, orchestratorPrompt, packetText, rescuePrompt, rescueText, reviewerPrompt, reviewText,
} from '../prompts/team.ts';
import { BudgetError, QuotaError } from '../providers/quota.ts';
import type { AgentAdapter, Purpose } from '../providers/types.ts';
import { definedCommands, detectChecks, hasTests, runCheck } from '../quality/checks.ts';
import { reportText } from '../quality/report.ts';
import { judge } from '../security/policy.ts';
import type { ContextService } from './context-service.ts';
import {
  bossesFirst, chainSprints, ManagerPlan, MAX_TASKS, ownerProblem, planProblem, QualityReview, Rescue, Review, RunPlan, scopesOverlap, sprintProblem, TaskResult, Triage, type PlanTask,
} from './decisions.ts';
import { RunBase } from './run-base.ts';

export interface AgentRunOptions {
  adapters: Partial<Record<ConnectionProvider, AgentAdapter>>;
  worktrees: string;
  targetOf: (connection: Connection) => Promise<ApiTarget | undefined>;
  /** Bağlantının modelleri. Verilmezse yeni ajan yöneticisinin bağlantısını kullanır ve otomatik geçiş yapılmaz. */
  modelsOf?: (connection: Connection) => Promise<ModelOption[]>;
  onError: (error: unknown) => void;
  /** Geçici hatadan sonra beklenecek süreler. */
  retryDelays?: number[];
  checkTimeout?: number;
  /** Oturum bu kadar sessiz kalırsa kullanıcı uyarılır. */
  silenceMs?: number;
}
/** Ajanı olmayan iş, kesin kontrollerdir. */
interface Job { agentId: string | null; provider: ConnectionProvider | null; scope: string[]; abort: AbortController; done: Promise<void> }
interface Call {
  run: RunRow; task: TaskRow; agentId: string; purpose: Purpose; access: 'read' | 'write'; cwd: string;
  system: string; prompt: string; resumeRef: string | undefined; schema?: z.ZodType; signal: AbortSignal;
  /** `read` oturumunun yine de çalıştırabildiği, kullanıcının onayladığı komutlar. */
  commands?: string[];
}

/** Yeterli geçmiş yokken karmaşıklık puanı başına varsayılan süre. */
const DEFAULT_MS_PER_POINT = 4 * 60_000;
const MIN_SAMPLES = 3;
const MAX_REVISIONS = 3;
const MAX_RESCUES = 2;
const SILENCE = 10 * 60_000;
const MAX_FIX_ROUNDS = 3;
const ACTIVE = ['analyzing', 'running', 'quality'];
const IN_PROGRESS = ['running', 'waiting_approval', 'reviewing', 'revision'];
const REVIEW_ROLES = ['inceleyici', 'test', 'guvenlik'];
/** Bağlantıların hazır olup olmadığı en çok bu kadar beklenir. */
const POOL_WAIT = 20_000;
const NO_CHECKS: Checks = { setup: '', commands: [] };

const CONTINUE = 'Oturum yarıda kesilmişti. Dosyaların şu anki durumuna bak ve görevi kaldığı yerden tamamla.';

/** Etkinlik metni araç çağrısından türetilir, ek model çağrısı yapılmaz (mimari bölüm 9.1). */
function describe(name: string, input: Record<string, unknown>) {
  const file = basename(String(input.file_path ?? ''));
  switch (name) {
    case 'Write': return tx(`${file} yazılıyor`, `Writing ${file}`);
    case 'Edit': return tx(`${file} düzenleniyor`, `Editing ${file}`);
    case 'Read': return tx(`${file} inceleniyor`, `Reading ${file}`);
    case 'Bash': return /\b(test|vitest|jest|pytest)\b/.test(String(input.command)) ? tx('Testler çalıştırılıyor', 'Running tests') : tx(`Komut: ${String(input.command).slice(0, 60)}`, `Command: ${String(input.command).slice(0, 60)}`);
    case 'Skill': return tx(`${String(input.skill ?? 'Skill')} kullanılıyor`, `Using ${String(input.skill ?? 'Skill')}`);
    case 'WebSearch': return tx(`Web'de aranıyor: ${String(input.query ?? '').slice(0, 60)}`, `Searching the web: ${String(input.query ?? '').slice(0, 60)}`);
    case 'WebFetch': return tx(`Okunuyor: ${URL.parse(String(input.url))?.hostname ?? 'web sayfası'}`, `Reading: ${URL.parse(String(input.url))?.hostname ?? 'web page'}`);
    default: return tx('Proje inceleniyor', 'Looking through the project');
  }
}

const choiceOf = (n: RunPlan['newAgents'][number]) => (n.connectionId && n.model ? { connectionId: n.connectionId, model: n.model } : undefined);
const messageOf = (error: unknown) => (error instanceof AppError ? error.message : 'beklenmeyen hata');

/**
 * Gerçek işleri yürütür. Sıradaki adım her zaman veritabanındaki görev durumlarından türetilir (`#tick`),
 * bu yüzden duraklatılan veya sunucuyla kapanan iş aynı yerden sürer. Onaya kadar projeye dokunulmaz.
 */
/** Klasörde belge ve ayar dışında bir şey yok, mimari de yazılmamış. */
function isBlank(cwd: string) {
  if (existsSync(join(cwd, 'docs', 'mimari.md'))) return false;
  return readdirSync(cwd, { withFileTypes: true }).every((e) => e.name.startsWith('.') || (e.isDirectory() ? e.name === 'docs' : /\.(md|txt)$|^licen[sc]e$/i.test(e.name)));
}

export class AgentRunService extends RunBase {
  readonly #options: AgentRunOptions;
  readonly #pool: ModelPool | null;
  readonly #jobs = new Map<string, Map<string, Job>>();
  readonly #answers = new Map<string, (decision: ApprovalDecision) => void>();
  /** "Bu iş boyunca" izin verilen komutlar. Sunucu kapanınca unutulur. */
  readonly #granted = new Map<string, Set<string>>();
  readonly #busy = new Set<string>();
  /** Kotası, bakiyesi veya bütçesi dolan bağlantılar. İş sürdürülünce yeniden denenir. */
  readonly #blocked = new Map<string, Map<string, string>>();
  /** Son zamanlama turunda başlatılamayan işlerin nedeni. */
  #skipped = { blocked: false, full: false };
  #git: Promise<unknown> = Promise.resolve();
  #closed = false;

  constructor(repo: Repository, bus: EventBus, contexts: ContextService, options: AgentRunOptions) {
    super(repo, bus, contexts);
    this.#options = options;
    const { modelsOf } = options;
    this.#pool = modelsOf ? new ModelPool((id) => modelsOf(this.repo.connection(id)!)) : null;
  }

  recover() {
    for (const p of this.repo.projects()) linkHidden(p.path, this.#store(p.id));
    for (const run of this.repo.openRuns()) {
      if (run.mode !== 'agent') continue;
      const until = this.repo.lastEventAt(run.id);
      this.bus.transaction(() => {
        this.#dropPermissions(run);
        if (ACTIVE.includes(run.status)) this.setStatus(run.id, 'paused', until);
        if (run.status === 'draft') this.setStatus(run.id, 'failed');
      });
    }
  }

  async stop() {
    this.#closed = true;
    await Promise.all([...this.#jobs.keys()].map((id) => this.#halt(id)));
  }

  #store(projectId: string) {
    return join(dirname(this.#options.worktrees), 'takip', projectId);
  }

  /** Takibin yeri süren işin altından değiştirilmez. */
  setupGit(projectId: string, place: GitPlace) {
    return this.#exclusive(projectId, async () => {
      const root = this.repo.project(projectId)!.path;
      if (this.repo.openRun(projectId)) throw conflict(tx('Bu projede süren bir iş var. Önce işi bitir veya iptal et.', 'This project has a run in progress. Finish or cancel it first.'));
      const git = await gitState(root);
      if (place === 'orca') {
        if (!git.branch) await useHidden(root, this.#store(projectId));
        return;
      }
      if (git.hidden) await leaveHidden(root, this.#store(projectId));
      await gitInit(root);
    });
  }

  /** Süren işte dosyalar ajanın çalışma kopyasından gösterilir. */
  viewRoot(projectId: string) {
    const run = this.repo.openRun(projectId);
    return run?.mode === 'agent' && run.worktree && existsSync(run.worktree) ? run.worktree : null;
  }

  /** `agentId` bir uzmansa işi tek başına yapar, boşsa orkestratör ekibe dağıtır. */
  async create(projectId: string, request: string, agentId: string | undefined, allowDirty: boolean) {
    const project = this.repo.project(projectId);
    if (!project) throw notFound('Proje');
    const agent = this.repo.agents(projectId).find((a) => (agentId ? a.id === agentId : a.kind === 'orchestrator'));
    if (!agent || (agentId && agent.kind !== 'specialist')) throw new AppError(400, tx('İşi yapacak uzmanı seç', 'Choose the specialist who will do the work'));
    this.#adapterOf(agent.id);
    return this.#exclusive(projectId, async () => {
      if (this.repo.openRun(projectId)) throw conflict(tx('Bu projede süren bir iş var', 'This project already has a run in progress'));
      const git = await gitState(project.path);
      if (!git.repo || !git.branch) throw conflict(tx('Proje, en az bir commit’i olan bir git deposu olmalı', 'The project must be a git repository with at least one commit'));
      if (git.dirty && !allowDirty) throw conflict(tx(`${git.dirty} dosyada commit edilmemiş değişiklik var`, `There are uncommitted changes in ${git.dirty} ${git.dirty === 1 ? 'file' : 'files'}`));

      await saveHidden(project.path);
      const id = randomUUID();
      const tree = await addWorktree(project.path, this.#options.worktrees, id);
      this.bus.transaction(() => {
        this.repo.insertAgentRun({ id, projectId, request, baseCommit: tree.baseCommit, baseBranch: tree.baseBranch, worktree: tree.cwd });
        const run = this.run(id);
        this.bus.emit('run.created', this.scope(run), { request, simulated: false });
        this.say(run, 'user', request);
        const task = this.#addTask(run, 'main', agent.id, null, {
          title: request.length > 60 ? `${request.slice(0, 59)}…` : request, goal: request, context: '',
          dependsOn: [], acceptanceCriteria: [], fileScope: [], complexity: 2,
        });
        this.repo.updateTask(task, { prompt: request });
        if (agentId) this.#replan(run);
        this.setStatus(id, agentId ? 'running' : 'analyzing');
      });
      this.#tick(id);
      return id;
    });
  }

  async pause(id: string) {
    if (!ACTIVE.includes(this.run(id).status)) throw conflict(tx('Yalnızca çalışan iş duraklatılır', 'Only a running run can be paused'));
    await this.#halt(id);
    if (ACTIVE.includes(this.run(id).status)) this.setStatus(id, 'paused');
  }

  resume(id: string) {
    return this.#exclusive(id, async () => {
      const run = this.run(id);
      if (run.status !== 'paused' || !run.pausedFrom) throw conflict(tx('İş duraklatılmış değil', 'The run is not paused'));
      await this.#halt(id);
      this.#blocked.delete(id);
      this.bus.transaction(() => {
        this.setStatus(id, run.pausedFrom!);
        // Sürdürmek kullanıcının "yeniden dene" kararıdır, sayaç baştan başlar.
        for (const t of this.repo.tasks(id)) if (t.status === 'failed') this.#again(run, t, null, 0);
        if (this.repo.tasks(id).length > 1) this.#replan(run);
      });
      this.#tick(id);
    });
  }

  cancel(id: string) {
    return this.#exclusive(id, async () => {
      const run = this.run(id);
      if (isRunOver(run.status)) throw conflict(tx('İş zaten bitti', 'The run has already finished'));
      await this.#halt(id);
      const root = this.repo.project(run.projectId)!.path;
      const { hidden } = await gitState(root).catch(() => ({ hidden: false }));
      const place = hidden ? ` (${this.#store(run.projectId)})` : '';
      // Yarım iş kaybolmasın diye dallarda bırakılır.
      const trees = new Map([[run.worktree, [] as string[]], ...this.repo.openTasks(id).map((t) => [t.worktree, t.output?.prepared?.artifacts ?? []] as const)]);
      for (const [tree, artifacts] of trees) {
        if (!tree || !existsSync(tree)) continue;
        await abortMerge(tree).then(() => commitAll(tree, tx(`Yarım kalan iş: ${run.request.slice(0, 60)}`, `Unfinished work: ${run.request.slice(0, 60)}`), artifacts)).catch(this.#options.onError);
      }
      let kept: string[] | null = null;
      try {
        kept = run.baseCommit ? await unmergedBranches(root, id, run.baseCommit) : [];
      } catch (error) {
        this.#options.onError(error);
      }
      this.bus.transaction(() => {
        for (const a of this.repo.pendingApprovals(id)) this.#settle(run, a.id, 'rejected');
        for (const t of this.repo.openTasks(id)) this.move(run, t.id, 'cancel');
        this.say(run, 'orchestrator', kept?.length === 0
          ? tx('İş iptal edildi, projen değişmedi.', 'The run was cancelled, your project did not change.')
          : tx(`İş iptal edildi, projen değişmedi. Yapılan değişiklikler şu dallarda duruyor: ${kept?.join(', ') ?? `orca/${id.slice(0, 8)}/…`}${place}`, `The run was cancelled, your project did not change. The work done so far is kept in these branches: ${kept?.join(', ') ?? `orca/${id.slice(0, 8)}/…`}${place}`));
        this.setStatus(id, 'cancelled');
      });
      // Dallar okunamadıysa hiçbiri silinmez.
      if (kept) await this.#cleanup(run, kept);
    });
  }

  /** Bekleyen isteğe yazılan yanıt: netleştirme, plan değişikliği veya düzeltme. */
  message(id: string, content: string) {
    const run = this.run(id);
    const approval = this.repo.pendingApprovals(id).find((a) => a.kind !== 'permission');
    if (!approval?.taskId || this.#busy.has(id) || !(ACTIVE.includes(run.status) || run.status.startsWith('awaiting'))) {
      throw conflict(tx('Ajan çalışırken mesaj gönderilemez. Önce işi duraklat veya bitmesini bekle.', 'You cannot send a message while the agent is working. Pause the run first or wait for it to finish.'));
    }
    if (approval.kind === 'checks') throw conflict(tx('Önce kontrol komutlarını onayla veya düzenle.', 'Approve or edit the check commands first.'));
    const task = this.repo.task(approval.taskId)!;
    this.bus.transaction(() => {
      this.say(run, 'user', content);
      this.#settle(run, approval.id, 'rejected');
      if (approval.kind === 'clarification') {
        this.#next(task, `Kullanıcının yanıtı: ${content}`);
      } else if (approval.kind === 'plan') {
        this.#next(task, `Kullanıcı planda değişiklik istedi: ${content}\nPlanı buna göre baştan ver.`);
        this.setStatus(id, 'analyzing');
      } else {
        this.move(run, task.id, 'request_revision');
        this.repo.updateTask(task.id, { revisions: 0 });
        this.#next(task, content);
        // Kullanıcının isteği yeni iştir: tur sayacı ve inceleyiciler baştan başlar.
        if (run.quality) this.#patch(id, { round: 0, again: null, open: [] });
        if (approval.kind === 'final' || run.status === 'quality') this.setStatus(id, this.repo.agent(task.agentId)!.kind === 'specialist' ? 'running' : 'analyzing');
      }
    });
    this.#tick(id);
  }

  /** `tiers`, plan onayında kullanıcının görev başına seçtiği seviyelerdir. */
  async resolveApproval(approvalId: string, decision: ApprovalDecision, tiers: Record<string, Tier> = {}) {
    const approval = this.repo.approval(approvalId);
    if (!approval) throw notFound('Onay isteği');
    if (approval.status !== 'pending') throw conflict(tx('Bu istek zaten yanıtlandı', 'This request has already been answered'));
    const run = this.run(approval.runId);
    if (approval.kind === 'permission') {
      this.bus.transaction(() => this.#settle(run, approvalId, decision));
      this.#answers.get(approvalId)?.(decision);
      return;
    }
    if (approval.kind === 'checks') {
      if (run.status === 'paused') throw conflict(tx('Önce işi sürdür', 'Resume the run first'));
      this.bus.transaction(() => {
        this.#settle(run, approvalId, decision);
        if (decision === 'rejected') this.#patch(run.id, { skipped: true });
        else this.repo.setChecks(run.projectId, run.quality!.proposal!);
      });
      this.#tick(run.id);
      return;
    }
    if (decision === 'rejected') return this.cancel(run.id);
    if (run.status === 'paused') throw conflict(tx('Önce işi sürdür', 'Resume the run first'));
    const task = this.repo.task(approval.taskId!)!;
    if (approval.kind !== 'final') {
      this.bus.transaction(() => {
        this.#settle(run, approvalId, decision);
        if (approval.kind === 'clarification') this.#next(task, 'Kullanıcı yanıt vermedi. Soruları makul varsayımlarla kendin yanıtla, varsayımlarını summary içinde yaz ve planı ver.');
        if (approval.kind === 'escalation' && run.status === 'quality') this.#patch(run.id, { step: 'final' });
        else if (approval.kind === 'escalation') this.repo.updateTask(task.id, { accepted: true });
        if (approval.kind === 'plan') {
          this.#applyPlan(run, task, RunPlan.parse(task.output?.plan), tiers);
          this.setStatus(run.id, 'running');
        }
      });
      this.#tick(run.id);
      return;
    }
    await this.#exclusive(run.id, async () => {
      const root = this.repo.project(run.projectId)!.path;
      const { hidden } = await gitState(root);
      await mergeRun(root, run.baseBranch!, run.id, `Orca: ${run.request.split('\n')[0]!.slice(0, 68)}`);
      this.bus.transaction(() => {
        this.#settle(run, approvalId, decision);
        this.move(run, task.id, 'accept');
        this.say(run, 'orchestrator', hidden ? tx('Değişiklikler projene aktarıldı.', 'The changes were applied to your project.') : tx(`Değişiklikler "${run.baseBranch}" dalına aktarıldı. Uzak depoya gönderilmedi.`, `The changes were applied to the "${run.baseBranch}" branch. Nothing was pushed to the remote.`));
        this.setStatus(run.id, 'completed');
      });
      await this.#cleanup(run, []);
    });
  }

  async diff(id: string): Promise<RunDiff> {
    const run = this.run(id);
    if (run.mode !== 'agent' || !run.worktree || !existsSync(run.worktree)) return { files: [], patch: '', truncated: false };
    return diff(run.worktree, run.baseCommit!, branchOf(id));
  }

  async checks(projectId: string): Promise<ProjectChecks> {
    const root = this.viewRoot(projectId) ?? this.repo.project(projectId)!.path;
    return { saved: this.repo.checks(projectId), detected: await detectChecks(root) };
  }

  /** Kaydetmek onaydır, bekleyen soru varsa iş bu komutlarla sürer. */
  saveChecks(projectId: string, checks: Checks) {
    const run = this.repo.openRun(projectId);
    this.bus.transaction(() => {
      this.repo.setChecks(projectId, checks);
      for (const a of run ? this.repo.pendingApprovals(run.id) : []) if (a.kind === 'checks') this.#settle(run!, a.id, 'approved');
    });
    if (run?.mode === 'agent') this.#tick(run.id);
  }

  /** Yeni sınır süren işlerde de hemen geçerlidir. Çalışan oturum kesilmez. */
  saveSettings(settings: Settings) {
    this.repo.setSettings(settings);
    for (const run of this.repo.openRuns()) if (run.mode === 'agent') this.#tick(run.id);
  }

  /** Çalışma biçimi veya görev sınırı değişince bekleyen görevler hemen yeniden değerlendirilir. */
  refresh(projectId: string) {
    const run = this.repo.openRun(projectId);
    if (run?.mode !== 'agent' || !ACTIVE.includes(run.status)) return;
    if (this.repo.tasks(run.id).length > 1) this.bus.transaction(() => this.#replan(run));
    this.#tick(run.id);
  }

  async #exclusive<T>(key: string, work: () => Promise<T>) {
    if (this.#busy.has(key)) throw conflict(tx('Önceki işlem sürüyor', 'The previous action is still running'));
    this.#busy.add(key);
    try {
      return await work();
    } finally {
      this.#busy.delete(key);
    }
  }

  /** Aynı depoda dal ve kopya işlemleri sırayla yapılır, git kilidi paylaşılmaz. */
  #inOrder<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#git.then(work, work);
    this.#git = next.catch(() => undefined);
    return next;
  }

  async #cleanup(run: RunRow, keep: string[]) {
    this.#granted.delete(run.id);
    this.#blocked.delete(run.id);
    const root = this.repo.project(run.projectId)!.path;
    await this.#inOrder(() => cleanRun(root, this.#options.worktrees, run.id, keep)).catch(this.#options.onError);
  }

  #adapterOf(agentId: string) {
    const agent = this.repo.agent(agentId)!;
    const connection = agent.connectionId ? this.repo.connection(agent.connectionId) : undefined;
    const adapter = connection && this.#options.adapters[connection.provider];
    if (!adapter) throw conflict(tx(`${agent.name} için bağlantı seçilmemiş. Ajanın panelinden bir model seç`, `No connection is chosen for ${agent.name}. Choose a model in the agent’s panel`));
    return { agent, connection, adapter };
  }

  #roles(): Role[] {
    return [...builtinRoles(), ...this.repo.customRoles()];
  }

  /** Görev alabilir mi? Yöneticinin altında iş yapabilecek biri olmalıdır. */
  #usable(team: Agent[], a: Agent): boolean {
    return this.#canWork(a) && (a.kind === 'specialist' || team.some((r) => r.managerId === a.id && this.#usable(team, r)));
  }

  /** Web'de araştırma yalnızca keşif rollerine, aracı destekliyorsa açılır. */
  #webOf(agent: Agent) {
    return DISCOVERY_ROLES.includes(agent.roleId) && !!this.#adapterOf(agent.id).adapter.web;
  }

  #canWork(agent: Agent) {
    const provider = agent.connectionId && this.repo.connection(agent.connectionId)?.provider;
    return !!provider && !!this.#options.adapters[provider];
  }

  #dropPermissions(run: RunRow) {
    for (const a of this.repo.pendingApprovals(run.id)) if (a.kind === 'permission') this.#settle(run, a.id, 'rejected');
  }

  async #halt(id: string) {
    const jobs = [...this.#jobs.get(id)?.values() ?? []];
    for (const j of jobs) j.abort.abort();
    this.bus.transaction(() => this.#dropPermissions(this.run(id)));
    await Promise.all(jobs.map((j) => j.done));
  }

  #request(run: RunRow, task: TaskRow, kind: ApprovalKind, title: string, detail: string, plan?: PlanPreview) {
    const approvalId = randomUUID();
    this.repo.insertApproval({ id: approvalId, runId: run.id, taskId: task.id, kind, title, detail });
    this.bus.emit('approval.requested', { ...this.scope(run), agentId: task.agentId, taskId: task.id }, { approvalId, kind, title, detail, ...(plan && { plan }) });
    return approvalId;
  }

  #settle(run: RunRow, approvalId: string, decision: ApprovalDecision) {
    const approval = this.repo.approval(approvalId)!;
    this.repo.resolveApproval(approvalId, decision);
    this.bus.emit('approval.resolved', { ...this.scope(run), taskId: approval.taskId }, { approvalId, decision });
    if (approval.kind === 'permission' && approval.taskId && !this.repo.pendingApprovals(run.id).some((a) => a.taskId === approval.taskId)
      && this.repo.task(approval.taskId)!.status === 'waiting_approval') this.move(run, approval.taskId, 'approval_answered');
  }

  async #authorize({ run, task, agentId, purpose, access, signal, commands = [] }: Call, root: string, tool: string, input: Record<string, unknown>) {
    if (tool === 'Bash' && !input.run_in_background && typeof input.command === 'string' && commands.includes(input.command.trim())) return { allow: true, reason: '' };
    const verdict = judge(root, tool, input, access, purpose === 'work' && this.#webOf(this.repo.agent(agentId)!));
    if (verdict.action === 'allow') return { allow: true, reason: '' };
    if (verdict.action === 'deny') return { allow: false, reason: verdict.reason };
    const stopped = { allow: false, reason: 'İş durduruldu.' };
    if (signal.aborted) return stopped;
    if (this.#granted.get(run.id)?.has(verdict.command)) return { allow: true, reason: '' };

    const approvalId = this.bus.transaction(() => {
      if (this.repo.task(task.id)!.status === 'running') this.move(run, task.id, 'ask_approval');
      return this.#request(run, task, 'permission', verdict.command, verdict.detail);
    });
    const decision = await new Promise<ApprovalDecision | null>((resolve) => {
      this.#answers.set(approvalId, resolve);
      signal.addEventListener('abort', () => resolve(null), { once: true });
    });
    this.#answers.delete(approvalId);
    if (!decision) return stopped;
    if (decision === 'approved_run') this.#granted.set(run.id, (this.#granted.get(run.id) ?? new Set()).add(verdict.command));
    return decision === 'rejected' ? { allow: false, reason: 'Kullanıcı bu komuta izin vermedi.' } : { allow: true, reason: '' };
  }

  // Görevler

  #addTask(run: RunRow, key: string, agentId: string, parentId: string | null, packet: TaskPacket) {
    const id = this.taskId(run, key);
    this.repo.insertTask({ id, runId: run.id, agentId, parentId, packet, dependsOn: packet.dependsOn });
    const { title, goal, dependsOn, acceptanceCriteria, complexity, sprint } = packet;
    this.bus.emit('task.created', { ...this.scope(run), agentId, taskId: id }, { title, goal, parentId, dependsOn, acceptanceCriteria, complexity, ...(sprint && { sprint }) });
    return id;
  }

  /** Kanban'da aynı anda sürebilecek görev sayısı, diğer biçimlerde sınır yoktur. */
  #wip(run: RunRow) {
    const { method, wipLimit } = this.repo.project(run.projectId)!;
    return method === 'kanban' ? wipLimit : Infinity;
  }

  #replan(run: RunRow) {
    const past = this.repo.msPerPoint();
    const known = past.length >= MIN_SAMPLES;
    const { maxSessions, maxPerProvider } = this.repo.settings();
    const team = new Map(this.repo.agents(run.projectId).map((a) => [a.id, a.connectionId]));
    const connections = new Set(this.repo.openTasks(run.id).map((t) => team.get(t.agentId)));
    this.plan(run, known ? past[Math.floor(past.length / 2)]! : DEFAULT_MS_PER_POINT, known ? past.length : 0,
      Math.min(maxSessions, maxPerProvider * Math.max(1, connections.size), this.#wip(run)));
  }

  #next(task: TaskRow, prompt: string) {
    this.repo.updateTask(task.id, { prompt, interrupted: false });
  }

  #handoff(run: RunRow, task: TaskRow, kind: HandoffKind, from: string, to: string, summary: string, title = task.packet.title) {
    this.bus.emit('handoff.sent', { ...this.scope(run), agentId: from, taskId: task.id }, {
      fromAgentId: from, toAgentId: to, kind, title, summary: summary.slice(0, 600), artifacts: [],
    });
  }

  #split(run: RunRow, parent: TaskRow, tasks: PlanTask[], tiers: Record<string, Tier> = {}) {
    this.#addTasks(run, parent, tasks, tiers);
    this.move(run, parent.id, 'split');
    this.#replan(run);
  }

  /** `after`, bütün yeni görevlerin ayrıca beklediği görevlerdir. Yeni kimlikleri döndürür. */
  #addTasks(run: RunRow, parent: TaskRow, tasks: PlanTask[], tiers: Record<string, Tier> = {}, after: string[] = []) {
    const count = this.repo.tasks(run.id).length;
    const key = new Map(tasks.map((t, i) => [t.id, `t${count + i}`]));
    // Bağımlılık kaydı, bağlandığı görev eklendikten sonra yazılabilir.
    const left = [...tasks];
    const added = new Set<string>();
    while (left.length) {
      const t = left.splice(left.findIndex((x) => x.dependsOn.every((d) => added.has(d))), 1)[0]!;
      const { id, agentId, ...packet } = { ...t, sprint: t.sprint ?? parent.packet.sprint };
      this.#addTask(run, key.get(id)!, agentId, parent.id, { ...packet, ...(tiers[id] && { userTier: tiers[id] }), dependsOn: [...after, ...t.dependsOn.map((d) => this.taskId(run, key.get(d)!))] });
      added.add(id);
    }
    return [...key.values()].map((k) => this.taskId(run, k));
  }

  /** Önerilen ajanları ekibe ekler ve görevlerdeki geçici kimlikleri gerçekleriyle değiştirir. */
  #hire(run: RunRow, plan: RunPlan): RunPlan {
    const roles = this.#roles();
    const hired = new Map<string, string>();
    for (const n of bossesFirst(plan.newAgents).sorted) {
      const agent = hire(this.repo, run.projectId, roles.find((r) => r.id === n.roleId)!, hired.get(n.managerId) ?? n.managerId, n.level, choiceOf(n));
      this.bus.emit('agent.created', { ...this.scope(run), agentId: agent.id }, { name: agent.name });
      hired.set(n.id, agent.id);
    }
    return { ...plan, newAgents: [], tasks: plan.tasks.map((t) => ({ ...t, agentId: hired.get(t.agentId) ?? t.agentId })) };
  }

  #applyPlan(run: RunRow, root: TaskRow, plan: RunPlan, tiers: Record<string, Tier>) {
    const { tasks } = this.#hire(run, plan);
    const scrum = this.repo.project(run.projectId)!.method === 'scrum' && plan.stage !== 'discovery';
    this.#split(run, root, scrum ? chainSprints(tasks) : tasks.map((t) => ({ ...t, sprint: undefined })), tiers);
  }

  // Zamanlayıcı

  #tick(id: string) {
    const outer = this.#skipped;
    const skipped = this.#skipped = { blocked: false, full: false };
    this.#schedule(id);
    this.#skipped = outer;
    // Kota yüzünden bekleyenlerden başka ilerleyecek iş kalmadıysa iş duraklar.
    if (!skipped.blocked || skipped.full || this.#jobs.get(id)?.size || this.repo.pendingApprovals(id).length) return;
    const run = this.run(id);
    if (!ACTIVE.includes(run.status)) return;
    this.bus.transaction(() => {
      this.say(run, 'orchestrator', tx(`İş duraklatıldı, ilerleyebilecek başka ajan kalmadı. ${[...this.#blocked.get(id)?.values() ?? []].join(', ')} kullanan ajanlara başka model seçebilir veya sorun giderilince işi sürdürebilirsin.`, `The run is paused, no other agent can move forward. Choose another model for the agents using ${[...this.#blocked.get(id)?.values() ?? []].join(', ')}, or resume the run once the problem is solved.`));
      this.setStatus(id, 'paused');
    });
  }

  #schedule(id: string) {
    if (this.#closed) return;
    const run = this.run(id);
    if (!ACTIVE.includes(run.status)) return;
    if (run.status === 'quality') {
      this.#tickQuality(run);
      return;
    }
    let tasks = this.repo.tasks(id);
    const done = new Set(tasks.filter((t) => t.status === 'done').map((t) => t.id));
    this.bus.transaction(() => {
      this.#announceSprint(run, tasks, done);
      for (const t of tasks) if (t.status === 'pending' && t.packet.dependsOn.every((d) => done.has(d))) this.move(run, t.id, 'dependencies_met');
      for (const t of tasks) {
        if (t.status !== 'waiting_children' || tasks.some((c) => c.parentId === t.id && !isTaskOver(c.status))) continue;
        const summary = tasks.filter((c) => c.parentId === t.id && c.status === 'done').map((c) => `${c.packet.title}: ${c.output?.summary ?? ''}`).join('\n');
        this.move(run, t.id, 'children_done');
        // Alt teslimler tek tek incelendi, yöneticinin bütünü ayrıca incelenmez. Bütünü kalite adımı denetler.
        this.repo.updateTask(t.id, { output: { ...t.output, summary }, accepted: true });
        if (!t.parentId && !t.output?.discovered && (t.output?.plan as RunPlan | undefined)?.stage === 'discovery') {
          this.repo.updateTask(t.id, { output: { ...t.output, summary, discovered: true }, accepted: false });
          this.move(run, t.id, 'request_revision');
          this.#next(t, buildPrompt(summary));
          this.setStatus(id, 'analyzing');
          this.say(run, 'orchestrator', tx('Araştırma ve mimari hazır. Şimdi bunlara göre yapım planını çıkarıyorum.', 'Research and architecture are ready. Now I am making the build plan from them.'));
        }
        if (t.parentId) this.#handoff(run, t, 'deliver', t.agentId, tasks.find((p) => p.id === t.parentId)!.agentId, summary);
      }
    });
    tasks = this.repo.tasks(id);
    const waiting = new Set(this.repo.pendingApprovals(id).filter((a) => a.kind !== 'permission').map((a) => a.taskId));
    const limit = this.#wip(run);
    // Alt görevlerini bekleyen yönetici sayılmaz, sayılsaydı sınır dolunca ekibi hiç başlayamazdı.
    const busy = new Set(tasks.filter((t) => t.parentId && (IN_PROGRESS.includes(t.status) || (t.status === 'ready' && this.#jobs.get(id)?.has(t.id)))).map((t) => t.id));
    for (const t of tasks) {
      if (waiting.has(t.id)) continue;
      const parent = tasks.find((p) => p.id === t.parentId);
      if (['ready', 'running', 'revision'].includes(t.status)) {
        if (t.status === 'ready' && parent && !busy.has(t.id) && busy.size >= limit) continue;
        this.#launch(run, t.id, t.agentId, t.packet.fileScope, (signal) => this.#work(run, t, signal).catch((error: unknown) => {
          if (signal.aborted || error instanceof QuotaError || !parent || this.repo.task(t.id)!.status !== 'running') throw error;
          this.#failTask(run, t.id, error);
        }));
        if (parent && this.#jobs.get(id)?.has(t.id)) busy.add(t.id);
      } else if (t.status === 'failed' && parent) {
        this.#launch(run, `karar:${t.id}`, parent.agentId, [], (signal) => this.#rescue(run, t, parent, signal));
      } else if (t.status === 'reviewing' && !parent) {
        this.#launch(run, t.id, t.agentId, [], () => this.#collect(run, t, run.quality?.round ? tx('Düzeltmeler bitti.', 'The fixes are done.') : tx('Ekip işi tamamladı.', 'The team finished the work.'), null));
      } else if (t.status === 'reviewing' && parent && !t.accepted) {
        this.#launch(run, `inceleme:${t.id}`, parent.agentId, [], (signal) => this.#review(run, t, parent, signal));
      } else if (t.status === 'reviewing' && parent) {
        // Üst işin dalına aynı anda tek teslim birleşir.
        this.#launch(run, `birlesme:${parent.id}`, this.#mergerOf(t, parent), [], (signal) => this.#merge(run, t, parent, signal));
      }
    }
  }

  /** Yeni sprintin ilk görevi açılırken bir kez yazılır: o ana kadar sprintin bütün görevleri sıradadır. */
  #announceSprint(run: RunRow, tasks: TaskRow[], done: Set<string>) {
    const top = tasks.filter((t) => t.packet.sprint && tasks.find((p) => p.id === t.parentId)?.parentId === null);
    const next = top.find((t) => t.status === 'pending' && t.packet.dependsOn.every((d) => done.has(d)))?.packet.sprint;
    if (!next || next === 1) return;
    const mine = top.filter((t) => t.packet.sprint === next);
    if (mine.some((t) => t.status !== 'pending')) return;
    this.say(run, 'orchestrator', tx(`Sprint ${next - 1} bitti. Sprint ${next} başlıyor: ${mine.map((t) => t.packet.title).join(', ')}.`, `Sprint ${next - 1} is done. Sprint ${next} is starting: ${mine.map((t) => t.packet.title).join(', ')}.`));
  }

  /** Çakışmayı işi bölen yönetici veya kıdemli ajan çözer. Orkestratör kod yazmadığı için onun altında teslim eden çözer. */
  #mergerOf(task: TaskRow, parent: TaskRow) {
    return this.repo.agent(parent.agentId)!.kind !== 'orchestrator' ? parent.agentId : task.agentId;
  }

  #launch(run: RunRow, key: string, agentId: string | null, scope: string[], work: (signal: AbortSignal) => Promise<void>) {
    const jobs = this.#jobs.get(run.id) ?? new Map<string, Job>();
    this.#jobs.set(run.id, jobs);
    if (jobs.has(key)) return;
    const active = [...this.#jobs.values()].flatMap((m) => [...m.values()]);
    let connection: Connection | null = null;
    try {
      if (agentId) connection = this.#adapterOf(agentId).connection;
    } catch (error) {
      this.#fail(run.id, error);
      return;
    }
    const provider = connection?.provider ?? null;
    if (connection && this.#blocked.get(run.id)?.has(connection.id)) {
      this.#skipped.blocked = true;
      return;
    }
    const { maxSessions, maxPerProvider } = this.repo.settings();
    if (active.length >= maxSessions || active.filter((j) => provider && j.provider === provider).length >= maxPerProvider) {
      this.#skipped.full = true;
      return;
    }
    if ([...jobs.values()].some((j) => (agentId && j.agentId === agentId) || scopesOverlap(j.scope, scope))) return;

    const abort = new AbortController();
    const job: Job = { agentId, provider, scope, abort, done: Promise.resolve() };
    jobs.set(key, job);
    job.done = Promise.resolve().then(() => work(abort.signal))
      .catch(async (error: unknown) => {
        if (abort.signal.aborted) return;
        if (error instanceof QuotaError && connection) {
          if (this.#block(run.id, connection, error) && !(error instanceof BudgetError)) await this.#switchOver(run, connection, abort.signal);
        }
        else this.#fail(run.id, error);
      })
      .finally(() => {
        jobs.delete(key);
        if (!jobs.size) this.#jobs.delete(run.id);
        if (abort.signal.aborted) return;
        // Boşalan yer başka projedeki işe de yarayabilir.
        for (const id of new Set([run.id, ...this.#jobs.keys()])) this.#tick(id);
      });
  }

  /** Dolan kota yalnızca o bağlantıyı durdurur, diğer bağlantıların ajanları sürer. Bu işte ilk kez dolduysa true döner. */
  #block(id: string, connection: Connection, error: QuotaError) {
    const blocked = this.#blocked.get(id) ?? new Map<string, string>();
    this.#blocked.set(id, blocked);
    if (blocked.has(connection.id)) return false;
    blocked.set(connection.id, connection.label);
    this.bus.transaction(() => this.say(this.run(id), 'orchestrator', `${connection.label}: ${error.message}.`));
    return true;
  }

  /** Bu işte kullanılabilecek hazır bağlantılar. */
  async #supplies(run: RunRow, signal: AbortSignal): Promise<Supply[]> {
    if (!this.#pool) return [];
    const usable = this.repo.connections().filter((c) => this.#options.adapters[c.provider]);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, POOL_WAIT);
      const end = () => { clearTimeout(timer); resolve(); };
      signal.addEventListener('abort', end, { once: true });
      void this.#pool!.load(usable).then(end, end);
    });
    return this.#pool.ready(usable).filter((s) => !this.#blocked.get(run.id)?.has(s.connection.id)).map((s) => ({ ...s, web: !!this.#options.adapters[s.connection.provider]?.web }));
  }

  /**
   * Kotası dolan bağlantının ajanlarını yakın seviyede başka bir hazır modele geçirir ve kullanıcıya bildirir. Kullanıcının
   * kilitlediği model değişmez. Anahtarla ücretlendirilen bağlantı ancak projede zaten kullanılıyorsa veya bütçe varsa seçilir.
   */
  async #switchOver(run: RunRow, from: Connection, signal: AbortSignal) {
    if (!this.#pool || !this.repo.settings().autoSwitch) return;
    const supplies = await this.#supplies(run, signal);
    if (signal.aborted) return;
    this.bus.transaction(() => {
      const team = this.repo.agents(run.projectId);
      const used = new Set(team.map((a) => a.connectionId));
      const capped = this.repo.project(run.projectId)!.budgetUsd !== null;
      const open = supplies.filter((s) => !s.paid || capped || used.has(s.connection.id));
      const lines: string[] = [];
      const locked: string[] = [];
      for (const agent of team.filter((a) => a.connectionId === from.id)) {
        if (agent.locked.includes('model')) {
          locked.push(agent.name);
          continue;
        }
        const next = fitting({ tier: agent.tier, web: DISCOVERY_ROLES.includes(agent.roleId) }, open).sort((a, b) => Number(a.paid) - Number(b.paid) || a.distance - b.distance || Number(a.weaker) - Number(b.weaker))[0];
        if (!next) continue;
        const choice = { connectionId: next.connection.id, model: next.model };
        this.repo.updateAgent({ ...agent, ...choice });
        this.bus.emit('agent.updated', { ...this.scope(run), agentId: agent.id }, choice);
        lines.push(`- ${agent.name}: ${next.connection.label}, ${next.model}${next.weaker ? tx(' (bir seviye daha hafif)', ' (one tier lighter)') : ''}`);
      }
      if (lines.length) this.say(run, 'orchestrator', tx(`İş durmasın diye ${from.label} kullanan ajanları başka modele geçirdim:\n${lines.join('\n')}\nBeğenmezsen ajanın Model sekmesinden değiştirebilirsin.`, `To keep the run going, I moved the agents using ${from.label} to another model:\n${lines.join('\n')}\nYou can change this in the agent’s Model tab.`));
      if (locked.length) this.say(run, 'orchestrator', tx(`Modelini sen seçtiğin için değiştirmediklerim: ${locked.join(', ')}. Bu ajanlar ${from.label} açılana veya sen başka model seçene kadar bekler.`, `I left these unchanged because you chose their model: ${locked.join(', ')}. They wait until ${from.label} is available again or you choose another model.`));
    });
  }

  /** Önerilen ajanların bağlantısı ve modeli plana yazılır ki onaylanan ile kurulan ekip aynı olsun. */
  #staff(run: RunRow, plan: RunPlan, supplies: Supply[]): RunPlan {
    const chosen = assign(plan.newAgents.map((n) => this.#needOf(n)), supplies, this.repo.agents(run.projectId));
    return { ...plan, newAgents: plan.newAgents.map(({ connectionId: _, model: __, ...n }) => ({ ...n, ...chosen.get(n.id) })) };
  }

  #needOf(n: RunPlan['newAgents'][number]): Need {
    const role = this.#roles().find((r) => r.id === n.roleId)!;
    return { id: n.id, tier: n.level ? LEVEL_TIER[n.level] : role.tier, reviewer: REVIEW_ROLES.includes(role.id) || role.permission === 'reviewer', web: DISCOVERY_ROLES.includes(role.id), connectionId: n.connectionId };
  }

  #connectionProblem(plan: RunPlan, supplies: Supply[]) {
    if (!supplies.length) return null;
    for (const n of plan.newAgents) {
      if (!n.connectionId) continue;
      const need = this.#needOf(n);
      const fit = fitting(need, supplies).map((o) => o.connection.id);
      if (!fit.includes(n.connectionId)) return `${n.id} için ${n.connectionId} bağlantısı kullanılamaz, ${need.tier} seviyesine uygun modeli yok. Kullanılabilecekler: ${fit.join(', ') || 'yok, connectionId alanını boş bırak'}`;
    }
    return null;
  }

  /** Hata işi öldürmez: neden gösterilir, kullanıcı sürdürebilir veya iptal edebilir. */
  #fail(id: string, error: unknown) {
    this.#options.onError(error);
    this.#stop(id, messageOf(error));
  }

  #stop(id: string, reason: string) {
    const run = this.run(id);
    if (!ACTIVE.includes(run.status)) return;
    for (const j of this.#jobs.get(id)?.values() ?? []) j.abort.abort();
    this.bus.transaction(() => {
      this.#dropPermissions(run);
      this.say(run, 'orchestrator', tx(`İş durdu: ${reason.replace(/\.$/, '')}. Sürdürebilir veya iptal edebilirsin.`, `The run stopped: ${reason.replace(/\.$/, '')}. You can resume or cancel it.`));
      this.setStatus(id, 'paused');
    });
  }

  // Başarısız görev

  /** Hata yalnızca bu görevi durdurur, kararı `#rescue` verir. */
  #failTask(run: RunRow, id: string, error: unknown) {
    this.#options.onError(error);
    const task = this.repo.task(id)!;
    const special = task.prompt && task.prompt !== packetText(task, this.#inputs(task)) ? task.prompt : undefined;
    this.bus.transaction(() => {
      this.repo.updateTask(id, { output: { summary: '', ...task.output, failure: messageOf(error), ask: task.output?.ask ?? special } });
      this.move(run, id, 'fail');
    });
  }

  #inputs(task: TaskRow) {
    return task.packet.dependsOn.map((d) => this.repo.task(d)!);
  }

  #again(run: RunRow, task: TaskRow, note: string | null, rescues: number) {
    const prompt = againText(task, this.#inputs(task), task.output?.failure ?? tx('bilinmeyen hata', 'unknown error'), note);
    this.repo.forgetProviderRefs(task.id);
    this.repo.updateTask(task.id, { output: { summary: '', ...task.output, rescues } });
    this.move(run, task.id, 'retry');
    this.#next(task, prompt);
  }

  /** Görevin modelinden bir sonraki eşlenmiş seviye. Kullanıcının seçtiği modele dokunulmaz. */
  #stronger(agent: Agent, task: TaskRow) {
    if (agent.kind !== 'specialist' || task.output?.lead || task.packet.userTier || agent.locked.includes('model')) return null;
    const connection = agent.connectionId ? this.repo.connection(agent.connectionId) : undefined;
    const map = connection ? tierModels(connection) : {};
    const now = this.modelOf(agent, task.packet);
    const tier = (['balanced', 'strong'] as const).find((t) => RANK.indexOf(t) > RANK.indexOf(now.tier) && map[t] && map[t] !== now.model);
    return tier ? { tier, model: map[tier]! } : null;
  }

  async #rescue(run: RunRow, task: TaskRow, parent: TaskRow, signal: AbortSignal) {
    const boss = this.repo.agent(parent.agentId)!;
    const agent = this.repo.agent(task.agentId)!;
    const tries = task.output?.rescues ?? 0;
    const error = (task.output?.failure ?? tx('bilinmeyen hata', 'unknown error')).replace(/\.$/, '');
    const failed = tx(`"${task.packet.title}" başarısız oldu (${error})`, `"${task.packet.title}" failed (${error})`);
    if (tries >= MAX_RESCUES) return this.#stop(run.id, tx(`${failed}, ${tries} yeniden deneme de yetmedi. ${agent.name} için başka model seçip yeniden deneyebilirsin`, `${failed}, and ${tries} ${tries === 1 ? 'retry was' : 'retries were'} not enough. You can choose another model for ${agent.name} and try again`));

    const team = this.repo.agents(run.projectId);
    const reports = boss.kind === 'orchestrator' ? team.filter((a) => a.kind !== 'orchestrator' && this.#usable(team, a)) : this.#reports(team, boss);
    // Düzeltme ve kıdemlinin böldüğü iş yeniden bölünmez.
    const workers = task.packet.fix || task.output?.lead ? [] : boss.kind === 'specialist' ? [...reports, boss] : reports;
    const stronger = this.#stronger(agent, task);
    const room = MAX_TASKS - this.repo.tasks(run.id).length;
    const cwd = await this.#worktree(run, task, parent);
    const decision = await this.#during(run, boss.id, tx(`${task.packet.title} neden başarısız oldu, bakılıyor`, `Looking into why ${task.packet.title} failed`), () => this.#decide({
      run, task: parent, agentId: boss.id, purpose: 'rescue', access: 'read', cwd, signal, resumeRef: undefined,
      system: rescuePrompt(boss, { stronger: stronger?.model ?? null, workers }), prompt: rescueText(task, agent.name, error, tries),
    }, Rescue, (r) => {
      if (r.action === 'stronger' && !stronger) return 'stronger bu görevde kullanılamaz';
      if (r.action !== 'split') return null;
      if (!workers.length) return 'split bu görevde kullanılamaz';
      return r.tasks.length ? planProblem({ tasks: r.tasks }, workers, [], room) : 'split için en az bir görev gerekli';
    }));
    if (signal.aborted) return;
    if (decision.action === 'escalate') return this.#stop(run.id, `${failed}. ${boss.name}: ${decision.note}`);
    this.bus.transaction(() => {
      const say = (what: string) => this.say(run, 'orchestrator', `${failed}. ${boss.name}: ${what}`);
      if (decision.action === 'split') {
        const waiting = this.repo.tasks(run.id).filter((t) => t.packet.dependsOn.includes(task.id));
        const parts = this.#addTasks(run, parent, decision.tasks.map((t) => ({ ...t, sprint: task.packet.sprint })), {}, task.packet.dependsOn);
        this.move(run, task.id, 'cancel');
        for (const t of waiting) {
          const dependsOn = t.packet.dependsOn.flatMap((d) => (d === task.id ? parts : [d]));
          this.repo.setDependencies(t, dependsOn);
          this.bus.emit('task.updated', { ...this.scope(run), agentId: t.agentId, taskId: t.id }, { dependsOn });
        }
        this.#replan(run);
        return say(tx(`görev ${parts.length} parçaya bölündü. ${decision.note}`, `the task was split into ${parts.length} parts. ${decision.note}`));
      }
      const raised = decision.action === 'stronger' ? stronger! : null;
      if (raised) this.repo.updateTask(task.id, { packet: { ...task.packet, raised: raised.tier } });
      this.#again(run, this.repo.task(task.id)!, decision.note, tries + 1);
      say(raised ? tx(`görev ${raised.model} modeliyle yeniden denenecek. ${decision.note}`, `the task will be retried with ${raised.model}. ${decision.note}`) : tx(`görev yeniden denenecek. ${decision.note}`, `the task will be retried. ${decision.note}`));
    });
  }

  // Oturumlar

  #branch(run: RunRow, task: TaskRow) {
    if (!task.parentId) return branchOf(run.id);
    const kind = this.repo.agent(task.agentId)!.kind === 'manager' ? 'd' : 't';
    return `orca/${run.id.slice(0, 8)}/${kind}-${task.id.split(':').at(-1)}`;
  }

  async #worktree(run: RunRow, task: TaskRow, parent: TaskRow | undefined): Promise<string> {
    if (!parent) return run.worktree!;
    if (task.worktree && existsSync(task.worktree)) return task.worktree;
    const path = join(this.#options.worktrees, `${run.id.slice(0, 8)}-${task.id.split(':').at(-1)}`);
    const root = this.repo.project(run.projectId)!.path;
    const { cwd, commit } = await this.#inOrder(() => addTaskWorktree(root, path, this.#branch(run, task), this.#branch(run, parent)));
    this.repo.updateTask(task.id, { worktree: cwd, output: { summary: '', baseCommit: commit, ...task.output } });
    return cwd;
  }

  async #work(run: RunRow, before: TaskRow, signal: AbortSignal) {
    const agent = this.repo.agent(before.agentId)!;
    const parent = before.parentId ? this.repo.task(before.parentId) : undefined;
    const cwd = await this.#worktree(run, before, parent);
    if (signal.aborted) return;
    const inputs = this.#inputs(before);
    // Altında ekip olan senior veya mid işi böler. Karar bir kez verilir, iş sürerken ekip değişse de görev yarıda dönmez.
    const own = parent?.agentId === agent.id;
    const lead = before.output?.lead ?? (!!parent && !own && !before.packet.fix && agent.kind === 'specialist' && this.#reports(this.repo.agents(run.projectId), agent).length > 0);
    let prompt = before.prompt ?? packetText(before, inputs);
    // Oturum başka bağlantıda sürdürülemez. Kullanıcı aracı değiştirdiyse yeni ajan görevin tamamını görür.
    const saved = this.repo.lastProviderRef(before.id)?.split('|');
    const [from, ref] = saved && saved.length === 1 ? ['claude', saved[0]] : saved ?? [];
    const moved = !!saved && from !== agent.connectionId;
    if (moved && before.prompt) {
      const plan = before.output?.plan ? `\n\nÖnceki planın: ${JSON.stringify(before.output.plan)}` : '';
      prompt = `${packetText(before, inputs)}${plan}\n\nBu görevi başka bir model yarıda bıraktı. Dosyaların şu anki durumuna bak.\n\nDevraldığın rolün kaydı:\n${agentRecord(this.repo, agent.id).slice(0, 8000)}\n\n${before.prompt}`;
    }
    this.bus.transaction(() => {
      if (before.status !== 'running') this.move(run, before.id, 'start');
      // Düzeltmenin aktarımı, bulguyu gönderen kalite adımında yazıldı.
      if (before.status === 'ready' && parent && !own && !before.packet.fix) this.#handoff(run, before, 'assign', parent.agentId, agent.id, before.packet.goal);
      this.repo.updateTask(before.id, { prompt: before.prompt ?? prompt, interrupted: true });
      if (lead) this.repo.updateTask(before.id, { output: { summary: '', ...this.repo.task(before.id)!.output, lead } });
    });
    const problem = agent.permission === 'developer' && !lead ? await this.#prepareTask(run, before.id, agent.id, cwd, signal) : null;
    if (signal.aborted) return;
    if (problem) prompt += `\n\nOrca'nın hazırlık komutu başarısız oldu, bağımlılıklar eksik olabilir:\n${problem}`;
    const task = this.repo.task(before.id)!;
    const call = {
      run, task, agentId: agent.id, cwd, signal, resumeRef: moved ? undefined : ref,
      // Oturum hiç açılamadıysa ajan görevi henüz görmemiştir, bu yüzden istem yinelenir.
      prompt: before.interrupted && !moved ? `${CONTINUE}\n\nGörev: ${prompt}` : prompt,
    };
    if (agent.kind !== 'specialist' || lead) return this.#plan(call, agent, parent);

    const commands = agent.permission === 'reviewer' ? (this.repo.checks(run.projectId)?.commands ?? []).map((c) => c.command) : [];
    const work = { ...call, purpose: 'work' as const, access: agent.permission === 'developer' ? 'write' as const : 'read' as const, commands, system: specialistPrompt(agent, commands, this.#webOf(agent)) };
    const output: TaskOutput = parent ? await this.#decide(work, TaskResult, () => null) : { summary: (await this.#ask(work)).text.trim() };
    // Okuma yetkili ajanın çalıştırdığı kontrolün artıkları teslim sayılmaz.
    if (agent.permission === 'developer') await commitAll(cwd, task.packet.title.slice(0, 72), task.output?.prepared?.artifacts);
    if (signal.aborted) return;
    if (!parent) {
      this.bus.transaction(() => {
        this.repo.updateTask(task.id, { prompt: null, interrupted: false, output: { ...output, ...(task.output?.prepared && { prepared: task.output.prepared }) } });
        this.move(run, task.id, 'deliver');
      });
      return this.#collect(run, task, output.summary || tx('Ajan özet yazmadan bitirdi.', 'The agent finished without writing a summary.'), agent.id);
    }
    this.bus.transaction(() => {
      this.repo.updateTask(task.id, { prompt: null, interrupted: false, accepted: own || !!task.packet.fix, output: { ...task.output, failure: undefined, ask: undefined, ...output } });
      this.move(run, task.id, 'deliver');
      if (!own) this.#handoff(run, task, 'deliver', agent.id, task.packet.fix ?? parent.agentId, output.summary);
    });
  }

  /**
   * Kullanıcı istediyse hazırlık komutunu görevin kopyasında ilk oturumdan önce bir kez çalıştırır. Üretilen dosyalar
   * teslime girmesin diye kaydedilir, değişen izlenen dosyalar (ör. kilit dosyası) geri alınır. Hata metnini döndürür.
   */
  async #prepareTask(run: RunRow, id: string, agentId: string, cwd: string, signal: AbortSignal): Promise<string | null> {
    const checks = this.repo.checks(run.projectId);
    const old = this.repo.task(id)!.output?.prepared;
    if (!checks?.prepareTasks || !checks.setup || old?.done) return null;
    const save = (prepared: TaskOutput['prepared']) => this.repo.updateTask(id, { output: { summary: '', ...this.repo.task(id)!.output, prepared: prepared! } });
    const before = old?.before ?? await untracked(cwd);
    const dirty = new Set(await modified(cwd));
    save({ before, artifacts: old?.artifacts ?? [], done: false });
    this.bus.emit('session.activity', { ...this.scope(run), agentId, taskId: id }, { text: tx('Çalışma kopyası hazırlanıyor', 'Preparing the working copy') });
    let done = false;
    try {
      const r = await runCheck(checks.setup, cwd, signal, this.#options.checkTimeout);
      done = true;
      return r.exitCode === 0 ? null : r.output.slice(-1500) || tx('Komut çıktı vermedi.', 'The command gave no output.');
    } finally {
      await restore(cwd, (await modified(cwd)).filter((p) => !dirty.has(p)));
      save({ before, artifacts: (await untracked(cwd)).filter((p) => !before.includes(p)), done });
    }
  }

  #reports(team: Agent[], boss: Agent) {
    return team.filter((a) => a.managerId === boss.id && this.#usable(team, a));
  }

  async #plan(call: Omit<Call, 'purpose' | 'access' | 'system'>, agent: Agent, parent: TaskRow | undefined) {
    const { run, task, signal } = call;
    const team = this.repo.agents(run.projectId);
    const room = MAX_TASKS - this.repo.tasks(run.id).length;
    const planning = { ...call, purpose: 'plan' as const, access: 'read' as const };
    if (parent) {
      const reports = this.#reports(team, agent);
      // Kıdemli ajan zor parçayı kendine ayırabilir.
      const workers = agent.kind === 'specialist' ? [...reports, agent] : reports;
      if (!reports.length) throw conflict(tx(`${agent.name} altında iş yapabilecek ajan yok`, `No agent under ${agent.name} can do the work`));
      const plan = await this.#decide({ ...planning, system: managerPrompt(agent, reports) }, ManagerPlan,
        (p) => (p.tasks.length ? planProblem(p, workers, [], room) : 'En az bir görev gerekli'));
      if (signal.aborted) return;
      this.bus.transaction(() => {
        this.repo.updateTask(task.id, { prompt: null, interrupted: false, output: { ...task.output, summary: plan.summary } });
        this.#split(run, task, plan.tasks);
      });
      return;
    }
    const usable = team.filter((a) => a.kind !== 'orchestrator' && this.#usable(team, a));
    // En alt katmandaki yöneticinin altına ajan eklenemez.
    const managers = team.filter((a) => canLead(a) && depthOf(team, a.id) < MAX_DEPTH);
    const roles = this.#roles();
    const discovered = !!task.output?.discovered;
    const { method, wipLimit } = this.repo.project(run.projectId)!;
    const supplies = await this.#supplies(run, signal);
    if (signal.aborted) return;
    const decided = await this.#decide({ ...planning, system: orchestratorPrompt(team, usable, roles, { blank: !discovered && isBlank(call.cwd), method, wipLimit, supplies }) }, RunPlan, (p) => {
      if (p.stage === 'discovery' && discovered) return 'Keşif bitti, şimdi stage build olmalı';
      return planProblem(p, usable, managers, room, roles) ?? (method === 'scrum' && p.stage !== 'discovery' ? sprintProblem(p.tasks) : null) ?? this.#unreviewed(p, team) ?? this.#connectionProblem(p, supplies);
    });
    const plan = this.#staff(run, decided, supplies);
    if (signal.aborted) return;
    if (!plan.questions.length && !plan.tasks.length) {
      this.bus.transaction(() => {
        this.repo.updateTask(task.id, { prompt: null, interrupted: false, output: { summary: plan.summary, discovered } });
        this.move(run, task.id, 'deliver');
      });
      return this.#collect(run, task, plan.summary, null);
    }
    this.bus.transaction(() => {
      // Kullanıcı "otomatik ekle" dediyse yalnızca iş planı sorulur.
      const ready = !plan.questions.length && this.repo.project(run.projectId)!.autoTeam ? this.#hire(run, plan) : plan;
      this.repo.updateTask(task.id, { prompt: null, interrupted: false, output: { summary: plan.summary, plan: ready, discovered } });
      if (plan.questions.length) {
        this.say(run, 'orchestrator', plan.questions.join('\n'));
        this.#request(run, task, 'clarification', tx('Bir noktayı netleştirelim', 'Let’s clear something up'), plan.questions.join('\n'));
        return;
      }
      this.say(run, 'orchestrator', plan.summary);
      this.setStatus(run.id, 'awaiting_plan_approval');
      this.#request(run, task, 'plan', plan.stage === 'discovery' ? tx('Önce araştırma ve mimari', 'Research and architecture first') : tx('Plan hazır', 'The plan is ready'), ...this.#preview(run, ready));
    });
  }

  /** Dosya değiştiren yapım işini, işi yapmayan biri denetlemelidir. */
  #unreviewed(plan: RunPlan, team: Agent[]) {
    if (!plan.tasks.length || plan.stage === 'discovery') return null;
    if ([...team, ...plan.newAgents].some((a) => REVIEW_ROLES.includes(a.roleId ?? ''))) return null;
    return 'Ekipte işi denetleyecek kimse yok. newAgents içine inceleyici rolünde bir ajan ekle, ona görev vermen gerekmez';
  }

  /** Planın sohbette ve şemada gösterilen hâli. */
  #preview(run: RunRow, plan: RunPlan): [string, PlanPreview] {
    const team = [...this.repo.agents(run.projectId)];
    const roles = this.#roles();
    const added = new Map<string, Agent>();
    const newAgents = bossesFirst(plan.newAgents).sorted.map((n) => {
      const role = roles.find((r) => r.id === n.roleId)!;
      const manager = added.get(n.managerId) ?? team.find((a) => a.id === n.managerId)!;
      const agent = newAgent(this.repo, run.projectId, role, team, manager, n.level, choiceOf(n));
      team.push(agent);
      added.set(n.id, agent);
      return { id: n.id, reason: n.reason, managerId: n.managerId, managerName: manager.name, icon: role.icon, agent, name: agent.name, model: agent.model,
        ...(n.model && { connectionId: agent.connectionId!, connection: this.repo.connection(agent.connectionId!)!.label }) };
    });
    const scrum = this.repo.project(run.projectId)!.method === 'scrum';
    const number = new Map(plan.tasks.map((t, i) => [t.id, i + 1]));
    const tasks = plan.tasks.map((t) => {
      const agent = team.find((a) => a.id === t.agentId) ?? newAgents.find((a) => a.id === t.agentId)!.agent;
      const { tier, model, reason, mapped } = this.modelOf(agent, { ...t });
      return {
        id: t.id, agentId: t.agentId, agentName: agent.name, title: t.title, after: t.dependsOn.map((d) => number.get(d)!),
        tier: agent.kind === 'specialist' && mapped ? tier : null, model, modelReason: reason, ...(scrum && t.sprint && { sprint: t.sprint }),
      };
    });
    const text = [
      ...tasks.map((t, i) => `${i + 1}. ${scrum && t.sprint ? `[Sprint ${t.sprint}] ` : ''}${t.agentName}: ${t.title}${t.after.length ? tx(` (${t.after.join(', ')} bitince)`, ` (after ${t.after.join(', ')})`) : ''}`),
      ...newAgents.map((n) => tx(`Ekibe eklenecek: ${n.name}, ${n.managerName} altında${n.connection ? `, ${n.connection} ile` : ''}. ${n.reason}`, `Joining the team: ${n.name}, under ${n.managerName}${n.connection ? `, with ${n.connection}` : ''}. ${n.reason}`)),
    ].join('\n');
    const past = this.repo.tokensPerTask();
    const at = (q: number) => Math.round(past[Math.round((past.length - 1) * q)]! * (tasks.length + 1) / 1000) * 1000;
    const estimate = past.length >= 3 ? { low: at(0.25), high: at(0.75), runs: past.length } : undefined;
    return [text, { stage: plan.stage ?? 'build', ...(estimate && { estimate }), tasks, newAgents: newAgents.map(({ agent: _, ...n }) => n) }];
  }

  /** İnceleme ve birleştirme, yöneticinin kendi görevi dışında yaptığı işlerdir. */
  async #during<T>(run: RunRow, agentId: string, text: string, work: () => Promise<T>) {
    const say = (busy: boolean) => this.bus.emit('agent.busy', { ...this.scope(run), agentId }, { busy, text: busy ? text : '' });
    say(true);
    try {
      return await work();
    } finally {
      say(false);
    }
  }

  async #review(run: RunRow, task: TaskRow, parent: TaskRow, signal: AbortSignal) {
    const reviewer = this.repo.agent(parent.agentId)!;
    const cwd = await this.#worktree(run, task, parent);
    const review = await this.#during(run, reviewer.id, tx(`${task.packet.title} inceleniyor`, `Reviewing ${task.packet.title}`), () => this.#decide({
      run, task: parent, agentId: reviewer.id, purpose: 'review', access: 'read', cwd, signal, resumeRef: undefined,
      system: reviewerPrompt(reviewer), prompt: reviewText(task, task.output!.baseCommit!),
    }, Review, (r) => (r.verdict === 'revise' && !r.feedback.trim() ? 'Düzeltme isteğinde feedback boş olamaz' : null)));
    if (signal.aborted) return;
    this.bus.transaction(() => {
      if (review.verdict === 'accept') return this.repo.updateTask(task.id, { accepted: true });
      if (review.verdict === 'escalate' || task.revisions >= MAX_REVISIONS) {
        this.#request(run, task, 'escalation',
          review.verdict === 'escalate' ? tx(`${reviewer.name} kararını bekliyor`, `${reviewer.name} needs your decision`) : tx(`${task.packet.title}: ${MAX_REVISIONS} düzeltme yetmedi`, `${task.packet.title}: ${MAX_REVISIONS} revisions were not enough`), review.feedback);
        return;
      }
      this.move(run, task.id, 'request_revision');
      this.repo.updateTask(task.id, { revisions: task.revisions + 1 });
      this.#next(task, `${reviewer.name} düzeltme istedi:\n${review.feedback}`);
      this.#handoff(run, task, 'revise', reviewer.id, task.agentId, review.feedback);
    });
  }

  async #merge(run: RunRow, task: TaskRow, parent: TaskRow, signal: AbortSignal) {
    const agent = this.repo.agent(this.#mergerOf(task, parent))!;
    const cwd = realpathSync.native(await this.#worktree(run, parent, parent.parentId ? this.repo.task(parent.parentId) : undefined));
    const files = await this.#inOrder(() => mergeInto(cwd, this.#branch(run, task), tx(`Birleştirme: ${task.packet.title.slice(0, 60)}`, `Merge: ${task.packet.title.slice(0, 60)}`)));
    if (files.length) {
      const others = this.repo.tasks(run.id).filter((t) => t.parentId === parent.id && t.status === 'done');
      await this.#during(run, agent.id, tx(`Çakışma çözülüyor: ${files.map((f) => basename(f)).join(', ')}`, `Resolving conflict: ${files.map((f) => basename(f)).join(', ')}`), async () => {
        let left = files;
        for (let i = 0; left.length && i < 2; i++) {
          await this.#ask({
            run, task: agent.id === parent.agentId ? parent : task, agentId: agent.id, purpose: 'merge', access: 'write', cwd, signal, resumeRef: undefined,
            system: mergerPrompt(agent), prompt: mergeText(task, others, left),
          });
          left = await conflictMarkers(cwd, files);
        }
        if (left.length) throw conflict(tx(`${agent.name} çakışmayı çözemedi: ${left.join(', ')}`, `${agent.name} could not resolve the conflict: ${left.join(', ')}`));
      });
    }
    await this.#inOrder(() => finishMerge(cwd));
    if (signal.aborted) return;
    this.bus.transaction(() => {
      this.move(run, task.id, 'accept');
      if (!parent.parentId) this.say(run, 'orchestrator', task.output?.summary || tx(`${task.packet.title} tamamlandı.`, `${task.packet.title} is done.`), task.agentId);
    });
    if (task.worktree) {
      const path = join(this.#options.worktrees, `${run.id.slice(0, 8)}-${task.id.split(':').at(-1)}`);
      await this.#inOrder(() => removeWorktree(this.repo.project(run.projectId)!.path, path));
    }
  }

  /** Bütün iş `run` dalında toplandı: değişiklik varsa kaliteden geçer. */
  async #collect(run: RunRow, task: TaskRow, text: string, agentId: string | null) {
    const [changes, commit] = await Promise.all([diff(run.worktree!, run.baseCommit!, branchOf(run.id)), headOf(run.worktree!)]);
    if (!ACTIVE.includes(this.run(run.id).status)) return;
    this.bus.transaction(() => {
      this.say(run, 'orchestrator', text, agentId);
      if (!changes.files.length) {
        this.move(run, task.id, 'accept');
        this.setStatus(run.id, 'completed');
        return;
      }
      const old = this.run(run.id).quality;
      // Aynı hâl daha önce denetlendiyse yinelenmez.
      const same = !!old?.report && old.report.result !== 'failed' && old.commit === commit;
      this.#patch(run.id, { step: same ? 'final' : 'checks', commit });
      this.setStatus(run.id, 'quality');
    });
    if (!changes.files.length) await this.#cleanup(run, []);
  }

  // Kalite

  #patch(id: string, patch: Partial<QualityState>) {
    const fresh: QualityState = {
      step: 'checks', round: 0, commit: '', skipped: false, proposal: null, prepared: null, baseline: {}, checks: [],
      reviewers: [], reviews: {}, again: null, reviewedCommit: null, open: [], notes: [], report: null,
    };
    this.repo.setQuality(id, { ...fresh, ...this.run(id).quality, ...patch });
  }

  #tickQuality(run: RunRow) {
    if (this.repo.pendingApprovals(run.id).some((a) => a.kind !== 'permission')) return;
    const q = run.quality!;
    const root = this.repo.tasks(run.id).find((t) => !t.parentId)!;
    if (q.step === 'checks') this.#launch(run, 'kalite:kontrol', null, [], (signal) => this.#check(run, root, signal));
    if (q.step === 'triage') this.#launch(run, 'kalite:ayristirma', this.#lead(run).id, [], (signal) => this.#triage(run, root, signal));
    if (q.step === 'final') this.#launch(run, 'kalite:son', null, [], () => this.#propose(run, root));
    if (q.step === 'review') {
      for (const id of q.reviewers) if (!q.reviews[id]) this.#launch(run, `kalite:${id}`, id, [], (signal) => this.#inspect(run, root, id, signal));
    }
  }

  /** Kalite Yöneticisi çalışamıyorsa yerine orkestratör bakar. */
  #lead(run: RunRow) {
    const team = this.repo.agents(run.projectId);
    const orchestrator = team.find((a) => a.kind === 'orchestrator')!;
    const manager = team.find((a) => a.roleId === 'kalite-y');
    return manager && this.#canWork(manager) ? manager : orchestrator;
  }

  /** Bulgunun dönebileceği görevler: dosya değiştiren ilk görevler. */
  #owners(run: RunRow) {
    const tasks = this.repo.tasks(run.id);
    const made = tasks.filter((t) => !t.packet.fix && t.status !== 'cancelled' && !t.output?.lead && this.repo.agent(t.agentId)!.kind === 'specialist');
    // Keşif belgelerinin sahibi, ancak ortada başka iş yoksa düzeltme alır.
    const built = made.filter((t) => !DISCOVERY_ROLES.includes(this.repo.agent(t.agentId)!.roleId));
    const all = built.length ? built : made;
    // Dosya değiştiremeyen ajana düzeltme gönderilmez.
    const writers = all.filter((t) => this.repo.agent(t.agentId)!.permission === 'developer');
    return writers.length ? writers : all;
  }

  /** İşi yapan ajan kendi işini denetlemez. Tek ajanlı işte bir inceleyici yeter. */
  #reviewers(run: RunRow, root: TaskRow) {
    const team = this.repo.agents(run.projectId);
    const authors = new Set(this.#owners(run).map((t) => t.agentId));
    const all = REVIEW_ROLES.flatMap((role) => team.find((a) => a.roleId === role && !authors.has(a.id) && this.#canWork(a)) ?? []);
    return (this.repo.agent(root.agentId)!.kind === 'specialist' ? all.slice(0, 1) : all).map((a) => a.id);
  }

  async #check(run: RunRow, root: TaskRow, signal: AbortSignal) {
    const q = run.quality!;
    const saved = this.repo.checks(run.projectId);
    if (!q.skipped && !saved) {
      const proposal = await detectChecks(run.worktree!);
      if (signal.aborted) return;
      if (proposal.commands.length) {
        // Algılama sürerken kullanıcı kendi komutlarını kaydetmiş olabilir.
        if (this.repo.checks(run.projectId)) return;
        this.bus.transaction(() => {
          this.#patch(run.id, { proposal });
          this.#request(run, root, 'checks', tx('İş bu komutlarla denetlensin mi?', 'Check the work with these commands?'), [proposal.setup, ...proposal.commands.map((c) => c.command)].filter(Boolean).join('\n'));
        });
        return;
      }
    }
    const checks = (!q.skipped && saved) || NO_CHECKS;
    const results = checks.commands.length ? await this.#runChecks(run, checks, signal) : [];
    if (signal.aborted) return;
    const failed = results.filter((r) => r.status === 'failed');
    this.bus.transaction(() => {
      this.#patch(run.id, { checks: results });
      if (!failed.length) {
        const again = q.again?.filter((id) => this.#canWork(this.repo.agent(id)!));
        const reviewers = again?.length ? again : this.#reviewers(run, root);
        this.#patch(run.id, { step: 'review', reviewers, reviews: {} });
        if (!reviewers.length) this.#conclude(run, root);
        return;
      }
      this.#report(run, [], false);
      const owners = this.#owners(run);
      if (q.round < MAX_FIX_ROUNDS && owners.length > 1) this.#patch(run.id, { step: 'triage' });
      else this.#fix(run, root, failed.map((c) => ({ taskId: owners[0]!.id, text: failureText(c) })), this.#lead(run).id);
    });
  }

  /** İş dalını ayrı kopyada denetler. Başarısız komut, işin başladığı commit'te de denenir. */
  async #runChecks(run: RunRow, checks: Checks, signal: AbortSignal) {
    const q = run.quality!;
    const project = this.repo.project(run.projectId)!.path;
    const path = join(this.#options.worktrees, `${run.id.slice(0, 8)}-kalite`);
    let prepared = existsSync(path) ? q.prepared : null;
    const execute = (command: string, cwd: string) => runCheck(command, cwd, signal, this.#options.checkTimeout);
    const open = async (commit: string) => {
      const cwd = await this.#inOrder(() => checkoutAt(project, path, commit));
      const key = `${checks.setup}\n${await manifestKey(cwd, commit)}`;
      if (!checks.setup || key === prepared) return { cwd, setup: null };
      prepared = null;
      this.#patch(run.id, { prepared });
      const setup = await execute(checks.setup, cwd);
      if (setup.exitCode === 0) {
        prepared = key;
        this.#patch(run.id, { prepared });
      }
      return { cwd, setup };
    };
    const results: CheckResult[] = [];
    await this.#during(run, this.#lead(run).id, tx('Kontroller hazırlanıyor', 'Preparing the checks'), async () => {
      const { cwd, setup } = await open(q.commit);
      const defined = await definedCommands(cwd);
      if (setup && setup.exitCode !== 0) results.push({ name: tx('Hazırlık', 'Setup'), command: checks.setup, status: 'failed', ...setup });
      else {
        for (const c of checks.commands) {
          this.bus.emit('session.activity', { ...this.scope(run), agentId: this.#lead(run).id }, { text: tx(`${c.name} çalıştırılıyor`, `Running ${c.name}`) });
          const r = await execute(c.command, cwd);
          results.push({ ...c, status: r.exitCode === 0 ? 'passed' : 'failed', ...r });
        }
      }
      const baseline = { ...q.baseline };
      const unknown = results.filter((r) => r.status === 'failed' && baseline[r.command] === undefined);
      if (unknown.length) {
        this.bus.emit('session.activity', { ...this.scope(run), agentId: this.#lead(run).id }, { text: tx('Hata işten önce de var mıydı, bakılıyor', 'Checking whether the error existed before the run') });
        const base = await open(run.baseCommit!);
        const before = await definedCommands(base.cwd);
        for (const r of unknown) {
          const setupFailed = !!base.setup && base.setup.exitCode !== 0;
          // Başlangıç hâli hazırlanamıyorsa veya komut orada yoksa karşılaştırılamaz, hata yeni sayılır.
          const comparable = !setupFailed && !(defined(r.command) && !before(r.command));
          const old = r.command === checks.setup ? base.setup : comparable ? await execute(r.command, base.cwd) : null;
          baseline[r.command] = old && old.exitCode !== 0 ? old.output.slice(-1500) : null;
        }
        this.#patch(run.id, { baseline });
      }
      for (const r of results) if (r.status === 'failed' && typeof baseline[r.command] === 'string') r.status = 'known';
    });
    return results;
  }

  async #triage(run: RunRow, root: TaskRow, signal: AbortSignal) {
    const lead = this.#lead(run);
    const owners = this.#owners(run);
    const failed = run.quality!.checks.filter((c) => c.status === 'failed');
    const { fixes } = await this.#during(run, lead.id, tx('Hatanın kaynağı aranıyor', 'Looking for the source of the error'), () => this.#decide({
      run, task: root, agentId: lead.id, purpose: 'triage', access: 'read', cwd: run.worktree!, signal, resumeRef: undefined,
      system: triagePrompt(lead), prompt: triageText(owners, this.#names(run), failed, run.baseCommit!),
    }, Triage, (t) => ownerProblem(t.fixes, this.#keys(owners))));
    if (signal.aborted) return;
    const outputs = failed.map(failureText);
    this.bus.transaction(() => this.#fix(run, root, fixes.map((f) => ({ taskId: this.taskId(run, f.taskId), text: f.description })), lead.id, outputs));
  }

  #keys(tasks: TaskRow[]) { return tasks.map((t) => t.id.split(':').at(-1)!); }
  #names(run: RunRow) {
    const team = new Map(this.repo.agents(run.projectId).map((a) => [a.id, a.name]));
    return (id: string) => team.get(id) ?? id;
  }

  async #inspect(run: RunRow, root: TaskRow, reviewerId: string, signal: AbortSignal) {
    const reviewer = this.repo.agent(reviewerId)!;
    const lead = this.#lead(run).id;
    const owners = this.#owners(run);
    const q = run.quality!;
    this.#handoff(run, root, 'assign', lead, reviewerId, tx('Birleşen işin bütününü denetle.', 'Review the merged work as a whole.'), tx('Kalite denetimi', 'Quality review'));
    const { findings } = await this.#during(run, reviewerId, tx('İşin bütünü denetleniyor', 'Reviewing the work as a whole'), () => this.#decide({
      run, task: root, agentId: reviewerId, purpose: 'quality', access: 'read', cwd: run.worktree!, signal, resumeRef: undefined,
      system: qualityPrompt(reviewer),
      prompt: qualityText({
        request: run.request, tasks: owners, nameOf: this.#names(run), checks: q.checks, baseline: q.baseline, since: q.reviewedCommit ?? run.baseCommit!,
        open: q.open, notes: q.notes,
      }),
    }, QualityReview, (r) => ownerProblem(r.findings, this.#keys(owners))));
    if (signal.aborted) return;
    this.bus.transaction(() => {
      const { reviews, reviewers } = this.run(run.id).quality!;
      const mine: Finding[] = findings.map((f) => ({ ...f, taskId: this.taskId(run, f.taskId) }));
      const all = { ...reviews, [reviewerId]: mine };
      this.#patch(run.id, { reviews: all });
      this.#handoff(run, root, 'deliver', reviewerId, lead, mine.length ? mine.map(findingText).join('\n') : tx('Sorun bulunmadı.', 'No issues found.'), tx('Kalite denetimi', 'Quality review'));
      if (reviewers.every((id) => all[id])) this.#conclude(run, root);
    });
  }

  /** İncelemelerin hepsi geldi: ya düzeltmeye döner ya da iş sunulur. */
  #conclude(run: RunRow, root: TaskRow) {
    const q = this.run(run.id).quality!;
    const found = q.reviewers.flatMap((id) => q.reviews[id] ?? []);
    const blocking = found.filter(isBlocking);
    this.#patch(run.id, {
      notes: [...q.notes, ...found.filter((f) => !isBlocking(f))], open: blocking,
      again: blocking.length ? q.reviewers.filter((id) => q.reviews[id]?.some(isBlocking)) : null,
      reviewedCommit: q.reviewers.length ? q.commit : q.reviewedCommit,
    });
    this.#report(run, blocking, q.reviewers.length > 0);
    if (blocking.length) this.#fix(run, root, blocking.map((f) => ({ taskId: f.taskId, text: findingText(f) })), this.#lead(run).id);
    else this.#patch(run.id, { step: 'final' });
  }

  #report(run: RunRow, blocking: Finding[], reviewed: boolean) {
    const q = this.run(run.id).quality!;
    const failed = blocking.length > 0 || q.checks.some((c) => c.status === 'failed');
    const complete = reviewed && q.checks.length > 0 && q.checks.every((c) => c.status === 'passed');
    const report: QualityReport = {
      round: q.round + 1, result: failed ? 'failed' : complete ? 'passed' : 'incomplete', checks: q.checks, findings: [...blocking, ...q.notes],
      reviewed, skipped: q.skipped, hasTests: hasTests(this.repo.checks(run.projectId) ?? NO_CHECKS),
    };
    this.#patch(run.id, { report });
    this.bus.emit('quality.reported', this.scope(run), report);
  }

  /** Sorunları ilgili görevi yapan ajana geri gönderir. Sınır dolduysa karar kullanıcınındır. */
  #fix(run: RunRow, root: TaskRow, problems: { taskId: string; text: string }[], from: string, outputs: string[] = []) {
    const { round } = this.run(run.id).quality!;
    if (round >= MAX_FIX_ROUNDS) {
      this.#request(run, root, 'escalation', tx(`${MAX_FIX_ROUNDS} düzeltme turu yetmedi`, `${MAX_FIX_ROUNDS} rounds of fixes were not enough`), problems.map((p) => `- ${p.text.slice(0, 500)}`).join('\n'));
      return;
    }
    this.#patch(run.id, { round: round + 1 });
    const single = this.repo.agent(root.agentId)!.kind === 'specialist';
    // Aynı ajanın sorunları tek görevde toplanır.
    const groups = new Map<string, { owner: TaskRow; texts: string[] }>();
    for (const p of problems) {
      const owner = this.repo.task(p.taskId)!;
      const group = groups.get(owner.agentId) ?? { owner, texts: [] };
      group.texts.push(p.text);
      groups.set(owner.agentId, group);
    }
    this.move(run, root.id, single ? 'request_revision' : 'reopen');
    for (const { owner, texts } of groups.values()) {
      const goal = fixText([...texts, ...outputs]);
      let task = root;
      if (single) this.#next(root, goal);
      else {
        const { title, goal: first, context, fileScope, ...packet } = owner.packet;
        const id = this.#addTask(run, `t${this.repo.tasks(run.id).length}`, owner.agentId, root.id, {
          ...packet, title: tx(`Düzeltme: ${title}`, `Fix: ${title}`), goal, context: `Asıl görev: ${title}. ${first}`, fileScope: [], dependsOn: [], fix: from,
        });
        task = this.repo.task(id)!;
      }
      const boss = this.repo.agent(owner.agentId)!.managerId;
      const summary = texts.join('\n');
      if (boss && boss !== from) this.#handoff(run, task, 'revise', from, boss, summary);
      this.#handoff(run, task, 'revise', boss ?? from, owner.agentId, summary);
    }
    this.setStatus(run.id, 'running');
  }

  /** Kaliteden çıkan iş, raporuyla kullanıcıya sunulur. */
  async #propose(run: RunRow, task: TaskRow) {
    const { files } = await diff(run.worktree!, run.baseCommit!, branchOf(run.id));
    if (this.run(run.id).status !== 'quality') return;
    const added = files.reduce((n, f) => n + f.added, 0);
    const removed = files.reduce((n, f) => n + f.removed, 0);
    this.bus.transaction(() => {
      this.setStatus(run.id, 'awaiting_final_approval');
      this.#request(run, task, 'final', tx('Değişiklikler projeye aktarılsın mı?', 'Apply the changes to the project?'),
        tx(`${files.length} dosya, ${added} satır eklendi, ${removed} satır silindi.\n${reportText(run.quality!.report)}`, `${files.length} ${files.length === 1 ? 'file' : 'files'}, ${added} lines added, ${removed} lines removed.\n${reportText(run.quality!.report)}`));
    });
  }

  /** Şemaya uymayan karar bir kez geri gönderilir, yine hatalıysa oturum başarısızdır. */
  async #decide<T>(call: Omit<Call, 'schema'>, schema: z.ZodType<T>, check: (value: T) => string | null): Promise<T> {
    let { prompt, resumeRef } = call;
    for (let i = 0; i < 2; i++) {
      const { data, ref } = await this.#ask({ ...call, prompt, resumeRef, schema });
      const parsed = schema.safeParse(data);
      const problem = parsed.success ? check(parsed.data) : z.prettifyError(parsed.error);
      if (parsed.success && !problem) return parsed.data;
      prompt = `Verdiğin karar geçersiz: ${problem}\nDüzeltip kararı yeniden ver.`;
      resumeRef = ref;
    }
    throw conflict(tx(`${this.repo.agent(call.agentId)!.name} geçerli bir karar üretemedi`, `${this.repo.agent(call.agentId)!.name} could not produce a valid decision`));
  }

  /** Geçici sağlayıcı hatasında bekleyip aynı oturumu sürdürür. */
  async #ask(call: Call): Promise<{ text: string; data: unknown; ref: string | undefined }> {
    const delays = this.#options.retryDelays ?? [2000, 8000];
    let current = call;
    for (let i = 0; ; i++) {
      const state = { ref: current.resumeRef };
      try {
        return await this.#session(current, state);
      } catch (error) {
        if (call.signal.aborted || i >= delays.length || !(error instanceof AppError) || error.status !== 502) throw error;
        await new Promise((r) => setTimeout(r, delays[i]));
        if (call.signal.aborted) throw error;
        current = { ...call, resumeRef: state.ref, prompt: state.ref === call.resumeRef ? call.prompt : `${CONTINUE}\n\nGörev: ${call.prompt}` };
      }
    }
  }

  /** Bağlantının anahtarı varsa harcama kullanıcının faturasına yazılır. */
  #budget(run: RunRow, connection: Connection, model: string) {
    const price = connection.prices[model];
    const paid = !isSubscription(connection.provider) && (connection.hasKey || connection.headerNames.length > 0);
    const limit = paid ? this.repo.project(run.projectId)!.budgetUsd : null;
    if (limit !== null) {
      // Claude ücretini kendisi bildirir.
      if (!price && connection.provider !== 'anthropic') throw new BudgetError(tx(`iş bütçesi açıkken ${model} için fiyat gerekli, Bağlantılar ekranından gir`, `a price is needed for ${model} while the run budget is on, enter it in Connections`));
      if (this.repo.runCost(run.id) >= limit) throw new BudgetError(tx(`iş bütçesi (${limit} $) doldu`, `the run budget ($${limit}) is used up`));
    }
    const left = () => (limit === null ? undefined : limit - this.repo.runCost(run.id));
    const add = (input: number, output: number, reported: number | undefined) => {
      const usd = !paid ? undefined : price ? (input * price.input + output * price.output) / 1e6 : reported;
      if (!usd) return usd;
      const before = this.repo.runCost(run.id);
      this.repo.addCost(run.id, usd);
      if (limit !== null && before < limit * 0.8 && before + usd >= limit * 0.8) this.say(run, 'orchestrator', tx(`İş bütçesinin %80'i kullanıldı (tahmini ${(before + usd).toFixed(2)} / ${limit} $).`, `80% of the run budget is used (estimated $${(before + usd).toFixed(2)} / $${limit}).`));
      return usd;
    };
    return { left, add, limit };
  }

  async #session(call: Call, state: { ref: string | undefined }) {
    const { run, task, purpose, access, signal } = call;
    const { agent, connection, adapter } = this.#adapterOf(call.agentId);
    const cwd = realpathSync.native(call.cwd);
    // Seviye seçimi görevi yapan uzman içindir, inceleme ve birleştirme ajanın kendi modeliyle yapılır.
    const model = purpose === 'work' ? this.modelOf(agent, task.packet).model : agent.model;
    const budget = this.#budget(run, connection, model);
    const api = await this.#options.targetOf(connection);
    const session = this.repo.openSession(task.id);
    const target = { ...this.scope(run), agentId: agent.id, taskId: task.id };
    const used = new Set<string>();
    const pathOf = (input: Record<string, unknown>) => {
      const value = input.file_path ?? input.path;
      return typeof value === 'string' ? toPosix(relative(cwd, resolve(cwd, value))) : '';
    };
    const limit = this.#options.silenceMs ?? SILENCE;
    let silence: NodeJS.Timeout | undefined;
    const heard = () => {
      clearTimeout(silence);
      silence = setTimeout(() => {
        if (!signal.aborted) this.bus.emit('session.silent', target, { minutes: Math.max(1, Math.round(limit / 60_000)) });
      }, limit);
      silence.unref();
    };
    const events = adapter.run({
      agentId: agent.id, purpose, access, web: purpose === 'work' && this.#webOf(agent), schema: call.schema && z.toJSONSchema(call.schema, { target: 'draft-7' }) as Record<string, unknown>,
      cwd, systemPrompt: withInstructions(call.system, agent), prompt: call.prompt, resumeRef: call.resumeRef, context: agent.context, target: api, budgetUsd: budget.left(), signal, model,
      authorize: async (tool, input) => {
        clearTimeout(silence);
        const answer = await this.#authorize(call, cwd, tool, input);
        heard();
        return answer;
      },
    });
    heard();
    try {
      for await (const e of events) {
        heard();
        if (signal.aborted) break;
        switch (e.type) {
          case 'session':
            state.ref = e.ref;
            // İnceleme ve birleştirme oturumları görevin kendi oturumunun yerine geçmez.
            if (session && (purpose === 'work' || purpose === 'plan')) this.repo.setProviderRef(session.id, `${connection.id}|${e.ref}`);
            break;
          case 'text': this.bus.emit('session.activity', target, { text: e.text.replace(/\s+/g, ' ').slice(0, 160) }); break;
          case 'tool': {
            if (e.name === 'StructuredOutput') break;
            // Araç çalışmadan durulur, sürdürülünce konuşma aynı yerden devam eder.
            if ((budget.left() ?? 1) <= 0) throw new BudgetError(tx(`iş bütçesi (${budget.limit} $) doldu`, `the run budget ($${budget.limit}) is used up`));
            this.bus.emit('session.activity', target, { text: describe(e.name, e.input) });
            if (e.name === 'Skill') used.add(`skill:${String(e.input.skill)}`);
            const path = pathOf(e.input);
            if (path && !path.startsWith('..')) this.bus.emit('file.activity', target, { path, changed: false });
            break;
          }
          case 'tool_done':
            if (e.name === 'Write' || e.name === 'Edit') this.bus.emit('file.activity', target, { path: pathOf(e.input), changed: true });
            break;
          case 'usage':
            this.bus.transaction(() => {
              if (session) this.repo.addUsage(session.id, e.inputTokens, e.outputTokens);
              const costUsd = budget.add(e.inputTokens, e.outputTokens, e.costUsd);
              this.bus.emit('session.usage', target, { sessionId: session?.id ?? null, inputTokens: e.inputTokens, outputTokens: e.outputTokens, ...(costUsd !== undefined && { costUsd }) });
            });
            break;
          case 'context': this.contexts.record(agent.id, e, used); break;
          case 'done': if (!signal.aborted) return { text: e.text, data: e.data, ref: state.ref };
        }
      }
    } finally {
      clearTimeout(silence);
    }
    throw new Error(tx('Oturum sonuç vermeden bitti', 'The session ended without a result'));
  }
}

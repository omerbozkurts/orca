import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  isRunOver, totalTokens, type ApprovalDecision, type ArtifactRef, tx,
} from '@orca/shared';
import type { Repository, RunRow } from '../db/repository.ts';
import { AppError, conflict, notFound } from '../errors.ts';
import type { EventBus } from '../events/bus.ts';
import { localStep } from '../providers/fake/english.ts';
import type { Step } from '../providers/fake/steps.ts';
import type { ContextService } from './context-service.ts';
import { RunBase } from './run-base.ts';

export interface RunServiceOptions {
  scenario: readonly Step[];
  speed: number;
  scenarioVersion: number;
  agentId: (projectId: string, key: string) => string;
  /** Yalnızca örnek projede çağrılır. */
  writeFile: (root: string, path: string, content: string) => void;
  onError: (error: unknown) => void;
}

/** Senaryonun görevleri yaklaşık bu hızla ve genişlikte ilerler. */
const FAKE_MS_PER_POINT = 4000;
const FAKE_SLOTS = 3;

/** Örnek projede işi simülasyon senaryosundan yürütür. */
export class RunService extends RunBase {
  readonly #options: RunServiceOptions;
  readonly #active = new Map<string, AbortController>();

  constructor(repo: Repository, bus: EventBus, contexts: ContextService, options: RunServiceOptions) {
    super(repo, bus, contexts);
    this.#options = options;
  }

  /** Sunucu kapanırken yarım kalan işler duraklatılmış olarak açılır. */
  recover() {
    for (const run of this.repo.openRuns()) {
      if (run.mode !== 'fake') continue;
      // Simülasyon artık yalnızca örnek projede sürer.
      if (run.scenarioVersion !== this.#options.scenarioVersion || !this.repo.project(run.projectId)?.sample) {
        this.cancel(run.id);
        continue;
      }
      if (run.status !== 'paused' && !this.repo.pendingApproval(run.id)) this.setStatus(run.id, 'paused', this.repo.lastEventAt(run.id));
    }
  }

  stop() {
    for (const c of this.#active.values()) c.abort();
    this.#active.clear();
  }

  create(projectId: string, request: string) {
    if (!this.repo.project(projectId)?.sample) throw conflict(tx('Simülasyon yalnızca örnek projede çalışır', 'The simulation only runs in the sample project'));
    const id = randomUUID();
    this.bus.transaction(() => {
      if (this.repo.openRun(projectId)) throw conflict(tx('Bu projede süren bir iş var', 'This project already has a run in progress'));
      this.repo.insertRun(id, projectId, request, this.#options.scenarioVersion);
      this.bus.emit('run.created', { projectId, runId: id }, { request, simulated: true });
      this.say(this.run(id), 'user', request);
    });
    this.#play(id);
    return id;
  }

  pause(id: string) {
    this.#halt(id);
    this.setStatus(id, 'paused');
  }

  resume(id: string) {
    const run = this.run(id);
    if (run.status !== 'paused' || !run.pausedFrom) throw conflict(tx('İş duraklatılmış değil', 'The run is not paused'));
    this.setStatus(id, run.pausedFrom);
    this.#play(id);
  }

  cancel(id: string) {
    this.#halt(id);
    this.bus.transaction(() => {
      const run = this.run(id);
      if (isRunOver(run.status)) throw conflict(tx('İş zaten bitti', 'The run has already finished'));
      const approval = this.repo.pendingApproval(id);
      if (approval) {
        this.repo.resolveApproval(approval.id, 'rejected');
        this.bus.emit('approval.resolved', this.scope(run), { approvalId: approval.id, decision: 'rejected' });
      }
      for (const task of this.repo.openTasks(id)) this.move(run, task.id, 'cancel');
      this.setStatus(id, 'cancelled');
    });
  }

  message(id: string, content: string) {
    const run = this.run(id);
    const approval = this.repo.pendingApproval(id);
    if (approval?.kind !== 'clarification') throw conflict(tx('Simülasyon şu an mesaj beklemiyor', 'The simulation is not waiting for a message right now'));
    this.bus.transaction(() => {
      this.say(run, 'user', content);
      this.#resolve(approval.id, 'approved');
    });
    this.#play(id);
  }

  resolveApproval(approvalId: string, decision: ApprovalDecision) {
    const approval = this.repo.approval(approvalId);
    if (!approval) throw notFound('Onay isteği');
    if (approval.status !== 'pending') throw conflict(tx('Bu istek zaten yanıtlandı', 'This request has already been answered'));
    if (decision === 'rejected' && (approval.kind === 'plan' || approval.kind === 'final')) {
      this.cancel(approval.runId);
      return;
    }
    this.bus.transaction(() => this.#resolve(approvalId, decision));
    this.#play(approval.runId);
  }

  #halt(id: string) {
    this.#active.get(id)?.abort();
    this.#active.delete(id);
  }

  #resolve(approvalId: string, decision: ApprovalDecision) {
    const approval = this.repo.approval(approvalId)!;
    const run = this.run(approval.runId);
    this.repo.resolveApproval(approvalId, decision);
    this.bus.emit('approval.resolved', { ...this.scope(run), taskId: approval.taskId }, { approvalId, decision });
    if (!approval.taskId || approval.kind !== 'permission') return;
    this.move(run, approval.taskId, 'approval_answered');
    const gate = run.cursor ? localStep(this.#options.scenario[run.cursor - 1]!) : undefined;
    if (decision === 'rejected' && gate?.do === 'gate' && gate.rejected) {
      const { agentId } = this.repo.task(approval.taskId)!;
      this.bus.emit('session.activity', { ...this.scope(run), agentId, taskId: approval.taskId }, { text: gate.rejected });
    }
  }

  #play(id: string) {
    const run = this.run(id);
    if (this.#active.has(id) || run.status === 'paused' || isRunOver(run.status) || this.repo.pendingApproval(id)) return;
    const controller = new AbortController();
    this.#active.set(id, controller);
    this.#loop(id, controller.signal)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        this.#options.onError(error);
        this.setStatus(id, 'failed');
      })
      .finally(() => {
        if (this.#active.get(id) === controller) this.#active.delete(id);
      });
  }

  async #loop(id: string, signal: AbortSignal) {
    for (let cursor = this.run(id).cursor; cursor < this.#options.scenario.length; cursor++) {
      const step = localStep(this.#options.scenario[cursor]!);
      if (step.do === 'wait') await sleep(step.ms / this.#options.speed, undefined, { signal });
      this.bus.transaction(() => {
        this.#execute(this.run(id), step);
        this.repo.setCursor(id, cursor + 1);
      });
      if (step.do === 'gate') {
        this.#active.delete(id);
        return;
      }
    }
  }

  #execute(run: RunRow, step: Step) {
    const scope = this.scope(run);
    const agentId = (key: string) => this.#options.agentId(run.projectId, key);
    switch (step.do) {
      case 'wait':
        return;
      case 'run':
        return this.setStatus(run.id, step.to);
      case 'say':
        return this.say(run, 'orchestrator', step.text);
      case 'move':
        return this.move(run, this.taskId(run, step.task), step.event);
      case 'task': {
        const { key, agent, parent, title, goal, criteria = [], dependsOn = [], complexity } = step.spec;
        const packet = {
          title, goal, complexity, acceptanceCriteria: criteria,
          parentId: parent && this.taskId(run, parent),
          dependsOn: dependsOn.map((d) => this.taskId(run, d)),
        };
        const id = this.taskId(run, key);
        this.repo.insertTask({ id, runId: run.id, agentId: agentId(agent), parentId: packet.parentId, packet, dependsOn: packet.dependsOn });
        this.bus.emit('task.created', { ...scope, agentId: agentId(agent), taskId: id }, packet);
        this.plan(run, FAKE_MS_PER_POINT / this.#options.speed, 0, FAKE_SLOTS);
        return;
      }
      case 'act': {
        const taskId = this.taskId(run, step.task);
        const task = this.repo.task(taskId)!;
        const session = this.repo.openSession(taskId);
        if (!session) throw new Error(tx(`Açık oturum yok: ${taskId}`, `No open session: ${taskId}`));
        const target = { ...scope, agentId: task.agentId, taskId };
        this.bus.emit('session.activity', target, { text: step.text });
        // Her turda bağlamın tamamı yeniden gönderilir.
        const inputTokens = totalTokens(this.repo.agent(task.agentId)!.context);
        const outputTokens = Math.round(step.tokens / 8);
        this.repo.addUsage(session.id, inputTokens, outputTokens);
        this.bus.emit('session.usage', target, { sessionId: session.id, inputTokens, outputTokens });
        this.contexts.addTurn(task.agentId, step.tokens, step.uses);
        return;
      }
      case 'file': {
        const project = this.repo.project(run.projectId)!;
        const taskId = this.taskId(run, step.task);
        if (step.content !== undefined) this.#options.writeFile(project.path, step.path, step.content);
        this.bus.emit('file.activity', { ...scope, agentId: this.repo.task(taskId)!.agentId, taskId },
          { path: step.path, changed: step.content !== undefined });
        return;
      }
      case 'handoff': {
        const taskId = this.taskId(run, step.task);
        const artifacts: ArtifactRef[] = step.artifact ? [{ ...step.artifact, id: randomUUID() }] : [];
        for (const a of artifacts) this.repo.insertArtifact(taskId, a);
        this.bus.emit('handoff.sent', { ...scope, agentId: agentId(step.from), taskId }, {
          fromAgentId: agentId(step.from), toAgentId: agentId(step.to),
          kind: step.kind, title: step.title, summary: step.summary, artifacts,
        });
        return;
      }
      case 'gate': {
        const approvalId = randomUUID();
        const taskId = step.task ? this.taskId(run, step.task) : null;
        const agent = taskId ? this.repo.task(taskId)!.agentId : null;
        const { kind, title, detail } = step;
        this.repo.insertApproval({ id: approvalId, runId: run.id, taskId, kind, title, detail });
        this.bus.emit('approval.requested', { ...scope, agentId: agent, taskId }, { approvalId, kind, title, detail });
        return;
      }
      default:
        throw new AppError(500, tx('Bilinmeyen senaryo adımı', 'Unknown scenario step'));
    }
  }
}

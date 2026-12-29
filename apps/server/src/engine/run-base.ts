import { randomUUID } from 'node:crypto';
import { isRunOver, tierModels, type Agent, type RunStatus, tx } from '@orca/shared';
import type { Repository, RunRow, TaskPacket } from '../db/repository.ts';
import { conflict, notFound } from '../errors.ts';
import type { EventBus } from '../events/bus.ts';
import { taskModel } from '../org/tiers.ts';
import { schedule } from './schedule.ts';
import type { ContextService } from './context-service.ts';
import { assertRunTransition, nextTaskStatus, type TaskEvent } from './machines.ts';

/** Simülasyon ve gerçek işlerin ortak durum geçişleri. Durum ile olay aynı işlemde yazılır. */
export abstract class RunBase {
  protected readonly repo: Repository;
  protected readonly bus: EventBus;
  protected readonly contexts: ContextService;
  constructor(repo: Repository, bus: EventBus, contexts: ContextService) {
    this.repo = repo;
    this.bus = bus;
    this.contexts = contexts;
  }

  protected run(id: string) {
    const run = this.repo.run(id);
    if (!run) throw notFound('İş');
    return run;
  }
  protected scope(run: RunRow) {
    return { projectId: run.projectId, runId: run.id };
  }
  protected taskId(run: RunRow, key: string) {
    return `${run.id}:${key}`;
  }

  protected setStatus(id: string, to: RunStatus, until?: string) {
    this.bus.transaction(() => {
      const run = this.run(id);
      if (isRunOver(run.status)) throw conflict(tx('İş zaten bitti', 'The run has already finished'));
      if (run.status === 'paused' && to === 'paused') throw conflict(tx('İş zaten duraklatılmış', 'The run is already paused'));
      assertRunTransition(run.status, to, run.pausedFrom);
      this.repo.setRunStatus(id, to, to === 'paused' ? run.status : null);
      this.bus.emit('run.status_changed', this.scope(run), { from: run.status, to, ...(until && { until }) });
    });
  }

  protected say(run: RunRow, author: 'user' | 'orchestrator', content: string, agentId: string | null = null) {
    this.repo.insertMessage(randomUUID(), run.id, author, content, new Date().toISOString());
    this.bus.emit('session.message', { ...this.scope(run), agentId }, { author, content });
  }

  /** Başlamamış görevlerin takvimini yeniden hesaplar. `slots`, aynı anda sürebilecek görev sayısıdır. */
  protected plan(run: RunRow, msPerPoint: number, samples: number, slots: number) {
    const now = Date.now();
    const at = (ms: number) => new Date(ms).toISOString();
    const planned = schedule(this.repo.tasks(run.id).map((t) => ({ ...t, dependsOn: t.packet.dependsOn, complexity: t.packet.complexity })), { now, msPerPoint, slots });
    if (planned.length) this.bus.emit('plan.scheduled', this.scope(run), { samples, tasks: planned.map((p) => ({ taskId: p.id, start: at(p.start), end: at(p.end) })) });
  }

  /** Görevin çalışacağı model. Kilitli modeli yalnızca kullanıcı değiştirir. */
  protected modelOf(agent: Agent, packet: TaskPacket) {
    const connection = agent.connectionId ? this.repo.connection(agent.connectionId) : undefined;
    return taskModel(agent, connection ? tierModels(connection) : {}, packet);
  }

  protected move(run: RunRow, taskId: string, event: TaskEvent) {
    const task = this.repo.task(taskId);
    if (!task) throw new Error(tx(`Görev yok: ${taskId}`, `No such task: ${taskId}`));
    const to = nextTaskStatus(task.status, event);
    const scope = { ...this.scope(run), agentId: task.agentId, taskId };
    this.repo.setTaskStatus(taskId, to);
    this.bus.emit('task.status_changed', scope, { from: task.status, to });

    const session = this.repo.openSession(taskId);
    if (event === 'start' && !session) {
      const { model } = this.modelOf(this.repo.agent(task.agentId)!, task.packet);
      const sessionId = randomUUID();
      this.repo.insertSession(sessionId, taskId, task.agentId, model);
      this.bus.emit('session.started', scope, { sessionId, model });
    }
    if (to === 'done' || to === 'cancelled' || to === 'failed') {
      if (session) {
        const status = to === 'done' ? 'completed' : to;
        this.repo.endSession(session.id, status);
        this.bus.emit('session.ended', scope, { sessionId: session.id, status });
      }
      if (to !== 'failed') this.contexts.afterTaskEnded(task.agentId);
    }
  }
}

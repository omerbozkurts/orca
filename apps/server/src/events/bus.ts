import { randomUUID } from 'node:crypto';
import { parsePayload, type EventPayload, type EventType, type OrcaEvent } from '@orca/shared';
import type { Repository } from '../db/repository.ts';

export interface EventScope {
  projectId: string;
  runId: string | null;
  agentId?: string | null;
  taskId?: string | null;
}
type Listener = (event: OrcaEvent) => void;

/** Önce kaydeder, veritabanı işlemi tamamlanınca yayınlar. */
export class EventBus {
  readonly #repo: Repository;
  readonly #listeners = new Set<Listener>();
  #outbox: OrcaEvent[] = [];
  #depth = 0;

  constructor(repo: Repository) {
    this.#repo = repo;
  }

  subscribe(listener: Listener) {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  /** Durum değişikliği ile olayı aynı işlemde yazar. İç içe çağrılar dıştaki işleme katılır. */
  transaction<T>(fn: () => T): T {
    if (this.#depth > 0) return fn();
    this.#depth++;
    this.#repo.exec('BEGIN IMMEDIATE');
    let result: T;
    try {
      result = fn();
      this.#repo.exec('COMMIT');
    } catch (error) {
      this.#outbox = [];
      this.#repo.exec('ROLLBACK');
      throw error;
    } finally {
      this.#depth--;
    }
    const events = this.#outbox;
    this.#outbox = [];
    for (const event of events) for (const listener of this.#listeners) listener(event);
    return result;
  }

  emit<T extends EventType>(type: T, scope: EventScope, payload: EventPayload<T>) {
    this.transaction(() => {
      const event = {
        id: randomUUID(), ts: new Date().toISOString(), type,
        projectId: scope.projectId, runId: scope.runId,
        agentId: scope.agentId ?? null, taskId: scope.taskId ?? null,
        payload: parsePayload(type, payload),
      } as Omit<OrcaEvent, 'seq'>;
      const seq = this.#repo.insertEvent(event);
      this.#outbox.push({ ...event, seq } as OrcaEvent);
    });
  }
}

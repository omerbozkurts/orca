import {
  fixedTokens, MIN_COMPACT_WINDOW, shouldCompact, type AgentContext, type ContextItem, type ContextPatch, type EventPayload, tx,
} from '@orca/shared';
import type { Repository } from '../db/repository.ts';
import { AppError, conflict, notFound } from '../errors.ts';
import type { EventBus } from '../events/bus.ts';
import type { AgentEvent } from '../providers/types.ts';

type Reason = EventPayload<'context.updated'>['reason'];

/** Sıkıştırılan konuşmadan geriye kalan özetin yaklaşık oranı (simülasyon). */
const SUMMARY_RATIO = 0.12;

/** Kapatılmış ögeler dökümde görünmez, yeniden açılabilsin diye listede tutulur. */
function mergeItems(old: ContextItem[], fresh: Extract<AgentEvent, { type: 'context' }>['items'], used: Set<string>): ContextItem[] {
  const items = fresh.map((f): ContextItem => {
    const id = `${f.kind}:${f.name}`;
    const before = old.find((o) => o.id === id);
    return {
      ...f, id, enabled: true, locked: f.kind === 'system' || f.kind === 'tools',
      uses: (before?.uses ?? 0) + (f.kind !== 'skill' || used.has(id) ? 1 : 0),
    };
  });
  const ids = new Set(items.map((i) => i.id));
  return [...new Map(items.map((i) => [i.id, i])).values(), ...old.filter((o) => !o.enabled && !ids.has(o.id))];
}
const clampWindow = (wanted: number, max: number) => Math.max(MIN_COMPACT_WINDOW, Math.min(wanted, max));

export class ContextService {
  readonly #repo: Repository;
  readonly #bus: EventBus;
  constructor(repo: Repository, bus: EventBus) {
    this.#repo = repo;
    this.#bus = bus;
  }

  #agent(id: string) {
    const agent = this.#repo.agent(id);
    if (!agent) throw notFound('Ajan');
    return agent;
  }

  #save(agentId: string, reason: Reason, change: (c: AgentContext) => AgentContext) {
    return this.#bus.transaction(() => {
      const agent = this.#agent(agentId);
      const context = change(agent.context);
      this.#repo.setContext(agentId, context);
      const runId = this.#repo.openRun(agent.projectId)?.id ?? null;
      this.#bus.emit('context.updated', { projectId: agent.projectId, runId, agentId }, { reason, context });
      return context;
    });
  }

  update(agentId: string, patch: ContextPatch) {
    return this.#save(agentId, 'settings', (c) => {
      const wanted = new Map(patch.items?.map((i) => [i.id, i.enabled]));
      for (const id of wanted.keys()) {
        const item = c.items.find((i) => i.id === id);
        if (!item) throw notFound('Bağlam ögesi');
        if (item.locked) throw new AppError(400, tx(`${item.name} kapatılamaz`, `${item.name} cannot be turned off`));
      }
      const compactWindow = patch.compactWindow ?? c.compactWindow;
      if (compactWindow > c.windowTokens) throw new AppError(400, tx('Sıkıştırma boyutu model bağlamından büyük olamaz', 'The compaction size cannot exceed the model context'));
      return {
        ...c,
        compactWindow,
        autoCompact: patch.autoCompact ?? c.autoCompact,
        autoClear: patch.autoClear ?? c.autoClear,
        items: c.items.map((i) => ({ ...i, enabled: wanted.get(i.id) ?? i.enabled })),
      };
    });
  }

  /** Gerçek oturumun dökümünü kaydeder. */
  record(agentId: string, fresh: Extract<AgentEvent, { type: 'context' }>, used: Set<string>) {
    this.#save(agentId, 'usage', (c) => {
      const windowTokens = Math.max(fresh.windowTokens, MIN_COMPACT_WINDOW);
      return {
        ...c, windowTokens, messageTokens: fresh.messageTokens, items: mergeItems(c.items, fresh.items, used),
        compactWindow: clampWindow(c.compactWindow, windowTokens),
      };
    });
  }

  /** Bir model turunun konuşmaya eklediği içeriği ve kullanılan ögeleri işler. */
  addTurn(agentId: string, tokens: number, used: string[]) {
    const context = this.#save(agentId, 'usage', (c) => ({
      ...c,
      messageTokens: Math.min(c.messageTokens + tokens, Math.max(0, c.windowTokens - fixedTokens(c))),
      items: c.items.map((i) => (i.enabled && used.includes(i.id) ? { ...i, uses: i.uses + 1 } : i)),
    }));
    if (shouldCompact(context)) this.#compact(agentId, 'auto_compact');
  }

  #compact(agentId: string, reason: Reason) {
    return this.#save(agentId, reason, (c) => ({ ...c, messageTokens: Math.round(c.messageTokens * SUMMARY_RATIO) }));
  }

  compact(agentId: string) {
    const agent = this.#agent(agentId);
    if (!this.#repo.project(agent.projectId)?.sample) throw conflict(tx('Gerçek ajanda konuşma, sıkıştırma boyutuna ulaşınca özetlenir', 'For real agents, the conversation is summarized when it reaches the compaction size'));
    if (agent.context.messageTokens === 0) throw conflict(tx('Sıkıştırılacak konuşma yok', 'There is no conversation to compact'));
    return this.#compact(agentId, 'compact');
  }

  clear(agentId: string, reason: Reason = 'clear') {
    if (this.#repo.hasOpenTask(agentId)) throw conflict(tx('Ajanın açık görevi var. Görev bitince temizlenebilir.', 'The agent has an open task. You can clear it when the task is done.'));
    return this.#save(agentId, reason, (c) => ({ ...c, messageTokens: 0 }));
  }

  clearFinished(projectId: string) {
    this.#bus.transaction(() => {
      for (const a of this.#repo.agents(projectId)) {
        if (a.context.messageTokens > 0 && !this.#repo.hasOpenTask(a.id)) this.clear(a.id);
      }
    });
  }

  afterTaskEnded(agentId: string) {
    const { context } = this.#agent(agentId);
    if (context.autoClear && context.messageTokens > 0 && !this.#repo.hasOpenTask(agentId)) {
      this.clear(agentId, 'auto_clear');
    }
  }
}

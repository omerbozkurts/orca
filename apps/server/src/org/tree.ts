import type { Agent, OrcaEvent } from '@orca/shared';
import type { Repository } from '../db/repository.ts';

type Node = Pick<Agent, 'id' | 'managerId'>;

/** Ajanın katmanı, orkestratör 1'dir. Döngüde sonsuz döner, bu yüzden önce `isUnder` denetlenir. */
export function depthOf(team: Node[], id: string): number {
  const boss = team.find((a) => a.id === id)?.managerId;
  return boss ? depthOf(team, boss) + 1 : 1;
}

/** `id`, `top` ajanının kendisi veya altındakilerden biri mi? */
export function isUnder(team: Node[], id: string | null, top: string): boolean {
  return id !== null && (id === top || isUnder(team, team.find((a) => a.id === id)?.managerId ?? null, top));
}

/** İşte adı geçen ajanlar ve üst yöneticileri. Sonradan arşivlenenler de gelir ki eski iş eksik görünmesin. */
export function castOf(repo: Repository, projectId: string, events: OrcaEvent[]): Agent[] {
  const cast = new Map<string, Agent>();
  const add = (id: string | null) => {
    if (!id || cast.has(id)) return;
    const found = repo.agent(id);
    if (!found) return;
    const { projectId: _, ...agent } = found;
    cast.set(id, agent);
    add(agent.managerId);
  };
  for (const e of events) {
    add(e.agentId);
    if (e.type === 'handoff.sent') { add(e.payload.fromAgentId); add(e.payload.toAgentId); }
  }
  add(repo.agents(projectId).find((a) => a.kind === 'orchestrator')?.id ?? null);
  // Sıra ekiptekiyle aynı kalsın, arşivdekiler sona gelsin.
  const order = new Map(repo.agents(projectId).map((a, i) => [a.id, i]));
  return [...cast.values()].sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || 0);
}

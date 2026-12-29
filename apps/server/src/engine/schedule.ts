import { isTaskOver, type TaskStatus } from '@orca/shared';

export interface PlanItem { id: string; agentId: string; parentId: string | null; dependsOn: string[]; complexity: number; status: TaskStatus }
export interface Planned { id: string; start: number; end: number }
interface Limits { now: number; msPerPoint: number; slots: number }

/**
 * Başlamamış görevlerin tahmini takvimi. Motorun kurallarını izler: görev bağımlılıklarını bekler, bir ajan aynı anda
 * tek görev yapar, toplamda en çok `slots` görev sürer. Bölünmüş görev, parçalarının aralığını kaplar.
 */
export function schedule(items: PlanItem[], { now, msPerPoint, slots }: Limits): Planned[] {
  const byId = new Map(items.map((t) => [t.id, t]));
  const children = Map.groupBy(items, (t) => t.parentId);
  const waiting = (t: PlanItem) => t.status === 'pending' || t.status === 'ready';
  const span = new Map<string, Planned>();
  const free = new Map<string, number>();
  const pool = Array.from({ length: Math.max(1, Math.min(slots, items.length || 1)) }, () => now);

  const put = (t: PlanItem, start: number) => {
    const end = start + t.complexity * msPerPoint;
    span.set(t.id, { id: t.id, start, end });
    free.set(t.agentId, end);
    pool[pool.indexOf(Math.min(...pool))] = end;
  };
  /** Görevin bitişi. Bölünmüş görev son parçasıyla biter, henüz yerleşmediyse undefined. */
  const endOf = (t: PlanItem): number | undefined => {
    if (isTaskOver(t.status)) return now;
    const parts = children.get(t.id);
    if (!parts) return span.get(t.id)?.end;
    const ends = parts.map(endOf);
    return ends.includes(undefined) ? undefined : Math.max(...ends as number[]);
  };
  /** Üst görevin beklediklerini alt görevleri de bekler. */
  const readyAt = (t: PlanItem): number | undefined => {
    const above = t.parentId ? byId.get(t.parentId) : undefined;
    const times = [...t.dependsOn.flatMap((d) => byId.get(d) ?? []).map(endOf), ...(above ? [readyAt(above)] : [])];
    return times.includes(undefined) ? undefined : Math.max(now, ...times as number[]);
  };

  const leaves = items.filter((t) => !children.has(t.id) && !isTaskOver(t.status));
  // Süren görevlerin ajanı ve yeri doludur. Ne kadarının bittiği bilinmediği için tam süre sayılır.
  for (const t of leaves) if (!waiting(t)) put(t, now);
  let left = leaves.filter(waiting);
  while (left.length) {
    let best: { task: PlanItem; start: number } | undefined;
    for (const task of left) {
      const ready = readyAt(task);
      if (ready === undefined) continue;
      const start = Math.max(ready, free.get(task.agentId) ?? now, Math.min(...pool));
      if (!best || start < best.start) best = { task, start };
    }
    if (!best) break;
    put(best.task, best.start);
    left = left.filter((t) => t !== best.task);
  }

  // Üst görevler en alttan yukarı doğru parçalarının aralığını alır.
  const cover = (t: PlanItem): Planned | undefined => {
    const parts = children.get(t.id);
    if (!parts) return span.get(t.id);
    const spans = parts.flatMap((p) => cover(p) ?? []);
    if (!spans.length) return undefined;
    const all = { id: t.id, start: Math.min(...spans.map((s) => s.start)), end: Math.max(...spans.map((s) => s.end)) };
    span.set(t.id, all);
    return all;
  };
  for (const t of children.get(null) ?? []) cover(t);
  // Başlamış yaprağın ilk planı korunur. Bölünmüş görevin aralığı parçalarıyla birlikte değişir.
  return items.flatMap((t) => ((waiting(t) || children.has(t.id)) && !isTaskOver(t.status) ? span.get(t.id) ?? [] : []));
}

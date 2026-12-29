import type { HandoffView } from '@orca/shared';

/** Kenar kimliği, alttaki ajanın kimliğidir. `up` çizgide aşağıdan yukarı hareketi belirtir. */
export interface Segment { edge: string; up: boolean }
export interface Beam { id: string; handoffs: HandoffView[]; route: Segment[] }
export type BeamQueues = Record<string, Beam[]>;

const MAX_QUEUE = 3;

const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const lastByPair = new WeakMap<HandoffView[], Map<string, HandoffView>>();
/** İki ajan arasındaki son aktarım. Liste değişmedikçe bir kez taranır. */
export function lastBetween(handoffs: HandoffView[], a: string, b: string): HandoffView | undefined {
  let map = lastByPair.get(handoffs);
  if (!map) lastByPair.set(handoffs, map = new Map(handoffs.map((h) => [pair(h.fromAgentId, h.toAgentId), h])));
  return map.get(pair(a, b));
}

/** Doğrudan bağlı olmayan ajanlar arasındaki yol ortak üstten geçer. */
export function routeBetween(from: string, to: string, managerOf: ReadonlyMap<string, string | null>): Segment[] {
  const chain = (id: string) => {
    const out: string[] = [];
    for (let at: string | null | undefined = id; at && !out.includes(at); at = managerOf.get(at)) out.push(at);
    return out;
  };
  const up = chain(from);
  const down = chain(to);
  const common = up.find((id) => down.includes(id));
  if (!common) return [];
  return [
    ...up.slice(0, up.indexOf(common)).map((edge) => ({ edge, up: true })),
    ...down.slice(0, down.indexOf(common)).reverse().map((edge) => ({ edge, up: false })),
  ];
}

export function enqueue(queues: BeamQueues, beam: Beam): BeamQueues {
  const edge = beam.route[0]?.edge;
  if (!edge) return queues;
  const queue = queues[edge] ?? [];
  const last = queue.at(-1);
  // Aynı yolu izleyen fazla hüzmeler sayılı tek hüzmede birleşir.
  if (queue.length >= MAX_QUEUE && last && JSON.stringify(last.route) === JSON.stringify(beam.route)) {
    const merged = { ...last, handoffs: [...last.handoffs, ...beam.handoffs] };
    return { ...queues, [edge]: [...queue.slice(0, -1), merged] };
  }
  return { ...queues, [edge]: [...queue, beam] };
}

/** Çizginin sonuna gelen hüzmeyi kaldırır, yolu bitmediyse sonraki çizgiye geçirir. */
export function advance(queues: BeamQueues, edge: string, beamId: string): BeamQueues {
  const [head, ...rest] = queues[edge] ?? [];
  if (head?.id !== beamId) return queues;
  return enqueue({ ...queues, [edge]: rest }, { ...head, route: head.route.slice(1) });
}

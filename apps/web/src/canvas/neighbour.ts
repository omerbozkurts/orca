import type { Positions } from './layout.ts';

/** Ok tuşlarının şemada götürdüğü ajan: yukarı yönetici, aşağı ekip, yanlar aynı sıradakiler. */
export function neighbour(key: string, id: string, agents: { id: string; managerId: string | null }[], positions: Positions): string | null {
  const here = positions[id];
  const placed = agents.filter((a) => a.id !== id && positions[a.id]);
  if (!here) return null;
  const near = (list: typeof placed) => list.toSorted((a, b) => Math.abs(positions[a.id]!.x - here.x) - Math.abs(positions[b.id]!.x - here.x))[0]?.id ?? null;
  const level = placed.filter((a) => Math.abs(positions[a.id]!.y - here.y) < 1);
  switch (key) {
    case 'ArrowUp': return placed.find((a) => a.id === agents.find((b) => b.id === id)?.managerId)?.id ?? null;
    case 'ArrowDown': {
      const boss = agents.find((b) => b.id === id)?.managerId;
      const below = placed.filter((a) => a.managerId === boss && positions[a.id]!.y > here.y).toSorted((a, b) => positions[a.id]!.y - positions[b.id]!.y);
      return near(placed.filter((a) => a.managerId === id)) ?? below[0]?.id ?? null;
    }
    case 'ArrowLeft': return near(level.filter((a) => positions[a.id]!.x < here.x));
    case 'ArrowRight': return near(level.filter((a) => positions[a.id]!.x > here.x));
    case 'Home': return placed.find((a) => !a.managerId)?.id ?? null;
    default: return null;
  }
}

import { describe, expect, it } from 'vitest';
import { schedule, type PlanItem } from '../src/engine/schedule.ts';

const item = (id: string, extra: Partial<PlanItem> = {}): PlanItem => ({ id, agentId: id, parentId: null, dependsOn: [], complexity: 1, status: 'pending', ...extra });
const run = (items: PlanItem[], slots = 9) => Object.fromEntries(schedule(items, { now: 0, msPerPoint: 10, slots }).map((p) => [p.id, [p.start, p.end]]));

describe('takvim', () => {
  it('bağımlılığı, ajanın tek işini ve aynı anda süren görev sınırını izler', () => {
    expect(run([item('a', { complexity: 2 }), item('b', { dependsOn: ['a'] })])).toEqual({ a: [0, 20], b: [20, 30] });
    expect(run([item('a', { agentId: 'x' }), item('b', { agentId: 'x' })])).toEqual({ a: [0, 10], b: [10, 20] });
    expect(run([item('a'), item('b'), item('c')], 2)).toEqual({ a: [0, 10], b: [0, 10], c: [10, 20] });
  });

  it('bölünmüş görev parçalarını kaplar, onu bekleyen son parçayı bekler', () => {
    expect(run([
      item('ust', { status: 'waiting_children' }), item('p', { parentId: 'ust' }), item('q', { parentId: 'ust', dependsOn: ['p'], complexity: 3 }),
      item('ust2', { dependsOn: ['ust'], status: 'pending' }), item('r', { parentId: 'ust2' }),
    ])).toEqual({ ust: [0, 40], p: [0, 10], q: [10, 40], ust2: [40, 50], r: [40, 50] });
  });

  it('başlayan görevin planını değiştirmez ama ajanını ve yerini dolu sayar, biten görevi atlar', () => {
    expect(run([item('bitti', { status: 'done' }), item('a', { status: 'running', agentId: 'x' }), item('b', { agentId: 'x', dependsOn: ['bitti'] })])).toEqual({ b: [10, 20] });
    expect(run([item('a', { status: 'running' }), item('b')], 1)).toEqual({ b: [10, 20] });
  });
});

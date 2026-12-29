import { describe, expect, it } from 'vitest';
import type { HandoffView } from '@orca/shared';
import { advance, enqueue, routeBetween, type Beam, type BeamQueues } from './beams.ts';

const managers = new Map([['o', null], ['y', 'o'], ['k', 'o'], ['f', 'y'], ['t', 'k']]);
const beam = (id: string, route = [{ edge: 'y', up: false }]): Beam => ({ id, route, handoffs: [{ eventId: id } as HandoffView] });

describe('hüzme yolu', () => {
  it('doğrudan bağlı ajanlarda tek çizgidir', () => {
    expect(routeBetween('o', 'y', managers)).toEqual([{ edge: 'y', up: false }]);
    expect(routeBetween('f', 'y', managers)).toEqual([{ edge: 'f', up: true }]);
  });
  it('bağlı olmayan ajanlarda ortak üstten geçer', () => {
    expect(routeBetween('t', 'f', managers)).toEqual([
      { edge: 't', up: true }, { edge: 'k', up: true }, { edge: 'y', up: false }, { edge: 'f', up: false },
    ]);
  });
});

describe('hüzme sırası', () => {
  it('üçten fazlasını kayıp vermeden birleştirir', () => {
    const queues = ['1', '2', '3', '4', '5'].reduce<BeamQueues>((q, id) => enqueue(q, beam(id)), {});
    expect(queues.y).toHaveLength(3);
    expect(queues.y!.flatMap((b) => b.handoffs.map((h) => h.eventId))).toEqual(['1', '2', '3', '4', '5']);
  });
  it('sonraki çizgiye geçer, yol bitince kaybolur', () => {
    let q = enqueue({}, beam('1', [{ edge: 'k', up: true }, { edge: 'y', up: false }]));
    q = advance(q, 'k', '1');
    expect([q.k, q.y?.[0]?.id]).toEqual([[], '1']);
    expect(advance(q, 'y', '1').y).toEqual([]);
    expect(advance(q, 'y', 'baska')).toBe(q);
  });
});

import { expect, it } from 'vitest';
import { neighbour } from './neighbour.ts';

const agents = [{ id: 'o', managerId: null }, { id: 'y', managerId: 'o' }, { id: 'k', managerId: 'o' }, { id: 'f', managerId: 'y' }, { id: 't', managerId: 'k' }];
const at = { o: { x: 100, y: 0 }, y: { x: 0, y: 90 }, k: { x: 200, y: 90 }, f: { x: 0, y: 180 }, t: { x: 200, y: 180 } };
const go = (key: string, id: string) => neighbour(key, id, agents, at);

it('ok tuşları yöneticiye, ekibe ve aynı sıradakine gider', () => {
  expect([go('ArrowUp', 'f'), go('ArrowDown', 'k'), go('ArrowRight', 'f'), go('ArrowLeft', 't'), go('Home', 't')]).toEqual(['y', 't', 't', 'f', 'o']);
  expect([go('ArrowUp', 'o'), go('ArrowLeft', 'f'), go('ArrowDown', 't'), go('a', 't')]).toEqual([null, null, null, null]);
});

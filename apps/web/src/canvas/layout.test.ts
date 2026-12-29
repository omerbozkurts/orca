import { describe, expect, it } from 'vitest';
import { layoutTree, NODE } from './layout.ts';

const tree = (...sizes: number[]) => {
  const all: { id: string; managerId: string | null }[] = [{ id: 'o', managerId: null }];
  let level = ['o'];
  for (const n of sizes) level = level.flatMap((m) => Array.from({ length: n }, (_, i) => { all.push({ id: `${m}${i}`, managerId: m }); return `${m}${i}`; }));
  return all;
};

describe('şema yerleşimi', () => {
  it('küçük ekipte yönetici ekibinin ortasındadır', () => {
    const at = layoutTree(tree(3));
    expect(at.o!.x).toBe(at.o1!.x);
    expect([at.o0!.y, at.o2!.y]).toEqual([at.o1!.y, at.o1!.y]);
    expect(Object.values(at).some((p) => p.hang)).toBe(false);
  });

  it.each([[[3, 5]], [[4, 3, 3]], [[3, 4, 3]], [[1, 1, 1, 30]], [[2, 3, 2, 3]]])('%j ekibinde kartlar çakışmaz ve herkes yöneticisinin altındadır', (sizes) => {
    const team = tree(...sizes);
    const at = layoutTree(team);
    const all = Object.values(at);
    expect(all).toHaveLength(team.length);
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(Math.abs(a.x - b.x) >= NODE.width || Math.abs(a.y - b.y) >= NODE.height).toBe(true)));
    for (const a of team) if (a.managerId) expect(at[a.id]!.y).toBeGreaterThan(at[a.managerId]!.y);
  });

  it('kalabalık ekibi dikey ve ekrana oranlı dizer', () => {
    const at = layoutTree(tree(3, 4, 3));
    expect(at.o000!.hang).toBe(true);
    expect(Math.max(...Object.values(at).map((p) => p.x)) + NODE.width).toBeLessThan(2200);
    expect(Math.max(...Object.values(at).map((p) => p.y)) + NODE.height).toBeLessThan(1300);
  });

  it('boş ekipte yer üretmez', () => expect(layoutTree([])).toEqual({}));
});

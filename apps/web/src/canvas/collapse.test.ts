import { expect, it } from 'vitest';
import type { Agent, Department } from '@orca/shared';
import { foldTeam } from './collapse.ts';

const a = (id: string, managerId: string | null, departmentId: string | null) => ({ id, managerId, departmentId }) as Agent;
const d = (id: string, parentId: string | null = null) => ({ id, parentId, name: id, color: '' }) as Department;
const departments = [d('yazılım'), d('altyapı', 'yazılım'), d('kalite')];
const agents = [
  a('ork', null, null), a('yy', 'ork', 'yazılım'), a('backend', 'yy', 'yazılım'), a('ay', 'yy', 'altyapı'), a('devops', 'ay', 'altyapı'), a('test', 'ay', 'kalite'),
];

it('daraltılan departmanın yalnızca başı görünür, dışarıdaki ajan ona bağlanır', () => {
  const { visible, hidden, folds } = foldTeam(agents, departments, ['yazılım']);
  expect([...hidden]).toEqual(['backend', 'ay', 'devops']);
  expect(visible.map((x) => [x.id, x.managerId])).toEqual([['ork', null], ['yy', 'ork'], ['test', 'yy']]);
  expect(folds.get('yy')).toEqual({ id: 'yazılım', name: 'yazılım', hidden: 3, collapsed: true });
});

it('açıkken alt departman ayrıca daraltılabilir', () => {
  const { hidden, folds } = foldTeam(agents, departments, ['altyapı', 'silinmiş']);
  expect([...hidden]).toEqual(['devops']);
  expect([...folds].map(([id, f]) => [id, f.collapsed])).toEqual([['yy', false], ['ay', true]]);
});

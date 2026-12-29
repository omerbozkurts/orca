import type { Agent, Department } from '@orca/shared';

export interface Fold { id: string; name: string; hidden: number; collapsed: boolean }

/**
 * Daraltılan departmandan yalnızca en üstteki ajan görünür. Gizlenen birine bağlı olup departman dışında kalan ajan,
 * görünen en yakın üstüne bağlanır.
 */
export function foldTeam(agents: Agent[], departments: Department[], collapsed: readonly string[]) {
  const agent = new Map(agents.map((a) => [a.id, a]));
  const department = new Map(departments.map((d) => [d.id, d]));
  const inside = (a: Agent, id: string) => {
    for (let d = department.get(a.departmentId ?? ''); d; d = department.get(d.parentId ?? '')) if (d.id === id) return true;
    return false;
  };
  const managers = (a: Agent) => {
    const out: Agent[] = [];
    for (let m = agent.get(a.managerId ?? ''); m; m = agent.get(m.managerId ?? '')) out.push(m);
    return out;
  };
  const under = (a: Agent, id: string) => inside(a, id) && managers(a).some((m) => inside(m, id));
  const closed = departments.filter((d) => collapsed.includes(d.id));
  const hidden = new Set(agents.filter((a) => closed.some((d) => under(a, d.id))).map((a) => a.id));
  const folds = new Map<string, Fold>();
  const visible = agents.filter((a) => !hidden.has(a.id)).map((a) => {
    const own = department.get(a.departmentId ?? '');
    if (own && !under(a, own.id)) {
      const size = agents.filter((b) => inside(b, own.id) && managers(b).includes(a)).length;
      if (size) folds.set(a.id, { id: own.id, name: own.name, hidden: size, collapsed: closed.includes(own) });
    }
    return hidden.has(a.managerId ?? '') ? { ...a, managerId: managers(a).find((m) => !hidden.has(m.id))!.id } : a;
  });
  return { visible, hidden, folds };
}

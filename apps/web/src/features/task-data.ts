import { useEffect, useState } from 'react';
import { isRunOver, isTaskOver, type Agent, type Role, type TaskStatus, type TaskView } from '@orca/shared';
import { useStore } from '../store/workspace.ts';

export const taskTone: Partial<Record<TaskStatus, string>> = {
  running: 'text-assign', reviewing: 'text-ask', revision: 'text-revise', waiting_approval: 'text-revise', done: 'text-deliver', failed: 'text-danger',
};

export const COLUMNS = {
  waiting: ['pending'], ready: ['ready'], doing: ['running', 'waiting_children', 'revision', 'waiting_approval', 'failed'], review: ['reviewing'], over: ['done', 'cancelled'],
} satisfies Record<string, TaskStatus[]>;
export type Column = keyof typeof COLUMNS;

/** Kanban sınırına sayılan durumlar. Motordaki sayımla aynıdır. */
export const inProgress = (t: TaskView) => t.parentId !== null && ['running', 'waiting_approval', 'reviewing', 'revision'].includes(t.status);

/** Görevleri üst göreve göre sıralar, derinliği girinti olur. */
export function ordered(tasks: TaskView[], parent: string | null = null, depth = 0): { task: TaskView; depth: number }[] {
  return tasks.filter((t) => t.parentId === parent).flatMap((task) => [{ task, depth }, ...ordered(tasks, task.id, depth + 1)]);
}

/** Şimdiki zaman. İş duraklatılmışken son olayda durur. */
export function useNow() {
  const live = useStore((s) => !!s.view.run && s.view.run.status !== 'paused' && !isRunOver(s.view.run.status));
  const paused = useStore((s) => (s.view.run?.status === 'paused' && s.view.lastTs ? Date.parse(s.view.lastTs) : null));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  return paused ?? now;
}

/** Planın ne kadar gerisinde kaldığı. Tahmin kaba olduğu için küçük sapmalar gösterilmez. */
export function lateBy(t: TaskView, now: number) {
  if (!t.plannedStart || !t.plannedEnd || isTaskOver(t.status)) return 0;
  const [start, end] = [Date.parse(t.plannedStart), Date.parse(t.plannedEnd)];
  const late = now - (t.startedAt ? end : start);
  return late > (end - start) * 0.25 ? late : 0;
}

export const agentLabel = (agents: Agent[], roles: Role[], id: string) => {
  const agent = agents.find((a) => a.id === id);
  const role = roles.find((r) => r.id === agent?.roleId)?.name;
  // Ajan çoğu zaman rolünün adını taşır, aynı ad iki kez yazılmaz.
  return { agent, name: agent?.name ?? id, role: role && role !== agent?.name ? role : null, fullRole: role ?? null };
};

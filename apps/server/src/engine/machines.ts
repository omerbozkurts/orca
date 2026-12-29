import { isRunOver, isTaskOver, type RunStatus, type TaskStatus, tx } from '@orca/shared';

const taskTransitions = {
  dependencies_met: { pending: 'ready' },
  start: { ready: 'running', revision: 'running' },
  split: { running: 'waiting_children' },
  children_done: { waiting_children: 'reviewing' },
  ask_approval: { running: 'waiting_approval' },
  approval_answered: { waiting_approval: 'running' },
  deliver: { running: 'reviewing' },
  accept: { reviewing: 'done' },
  request_revision: { reviewing: 'revision' },
  // Kalite bulgusu, ekip işine yeni düzeltme görevleri ekler.
  reopen: { reviewing: 'waiting_children' },
  fail: { running: 'failed' },
  retry: { failed: 'ready' },
} as const satisfies Record<string, Partial<Record<TaskStatus, TaskStatus>>>;

export type TaskEvent = keyof typeof taskTransitions | 'cancel';

export function nextTaskStatus(from: TaskStatus, event: TaskEvent): TaskStatus {
  if (event === 'cancel' && !isTaskOver(from)) return 'cancelled';
  const to = event === 'cancel' ? undefined
    : (taskTransitions[event] as Partial<Record<TaskStatus, TaskStatus>>)[from];
  if (!to) throw new Error(tx(`Tanımsız görev geçişi: ${from} + ${event}`, `Undefined task transition: ${from} + ${event}`));
  return to;
}

const runFlow: Partial<Record<RunStatus, readonly RunStatus[]>> = {
  // Tek ajanlı iş doğrudan başlar (Faz 2).
  draft: ['analyzing', 'running'],
  analyzing: ['awaiting_plan_approval', 'quality', 'completed'],
  awaiting_plan_approval: ['running', 'analyzing'],
  // Keşif bitince orkestratör yapım planını hazırlar.
  running: ['analyzing', 'integrating', 'quality', 'awaiting_final_approval', 'completed'],
  integrating: ['quality'],
  // Kalite bulgusu düzeltilip dallar yeniden birleştirilebilir.
  quality: ['integrating', 'running', 'analyzing', 'awaiting_final_approval'],
  awaiting_final_approval: ['completed', 'running', 'analyzing'],
};

export function assertRunTransition(from: RunStatus, to: RunStatus, pausedFrom: RunStatus | null) {
  const allowed = !isRunOver(from) && (
    to === 'failed' || to === 'cancelled' ||
    (to === 'paused' ? from !== 'paused' : from === 'paused' ? to === pausedFrom : !!runFlow[from]?.includes(to))
  );
  if (!allowed) throw new Error(tx(`Tanımsız iş geçişi: ${from} → ${to}`, `Undefined run transition: ${from} → ${to}`));
}

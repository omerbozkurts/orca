import { Icon } from '../icons.tsx';
import { useStore } from '../store/workspace.ts';
import { span, tr, when } from '../tr.ts';
import type { TaskListProps } from './Tasks.tsx';
import { TaskPill } from './TaskPill.tsx';
import { agentLabel, COLUMNS, lateBy, type Column } from './task-data.ts';

/** Kartlar yalnızca işin yapıldığı görevlerdir. Bölünmüş görevin adı parçalarının kartında yazar. Durumu motor değiştirir, sürüklenmez. */
export function TaskBoard({ tasks, agents, roles, colors, now }: TaskListProps) {
  const all = useStore((s) => s.view.tasks);
  const open = useStore((s) => s.task);
  const setTask = useStore((s) => s.setTask);
  const split = new Set(Object.values(all).map((t) => t.parentId));
  const leaves = tasks.filter((t) => !split.has(t.id));
  return (
    <div className="grid h-full auto-cols-[minmax(156px,1fr)] grid-flow-col gap-2 overflow-x-auto px-4 pb-2" tabIndex={-1}>
      {(Object.keys(COLUMNS) as Column[]).map((id) => {
        const cards = leaves.filter((t) => (COLUMNS[id] as string[]).includes(t.status));
        return (
          <section key={id} aria-label={tr.columns[id]} data-testid={`sutun-${id}`} className="flex min-h-0 min-w-0 flex-col rounded-lg bg-ground">
            <h3 className="flex items-center justify-between px-3 pt-2.5 pb-2 font-medium">{tr.columns[id]}<span className="font-normal text-soft tabular-nums">{cards.length}</span></h3>
            <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-1.5 pb-1.5">
              {!cards.length && <li className="px-1.5 text-xs text-soft">{tr.columnEmpty}</li>}
              {cards.map((t) => {
                const { agent, name, role } = agentLabel(agents, roles, t.agentId);
                const parent = t.parentId ? all[t.parentId] : undefined;
                const late = lateBy(t, now);
                return (
                  <li key={t.id}>
                    <button type="button" id={`gorev-${t.id}`} aria-pressed={open === t.id} onClick={() => setTask(t.id)}
                      className={`block w-full rounded-md border bg-surface px-2.5 py-2 text-left transition-colors hover:border-soft ${open === t.id ? 'border-accent' : 'border-line'}`}>
                      <span className="line-clamp-3 font-medium break-words">{t.title}</span>
                      {parent?.parentId && <span className="mt-0.5 block truncate text-xs text-soft" title={parent.title}>{parent.title}</span>}
                      <span className="mt-2 flex items-start gap-1.5 text-xs">
                        <span className="pt-px" style={{ color: (agent?.departmentId && colors.get(agent.departmentId)) || 'var(--soft)' }}><Icon name={agent?.icon ?? 'layers'} size={14} /></span>
                        <span className="min-w-0"><span className="block truncate" title={name}>{name}</span>{role && <span className="block truncate text-soft" title={role}>{role}</span>}</span>
                      </span>
                      <span className="mt-1.5 flex flex-wrap gap-x-2 text-xs text-soft tabular-nums">
                        {t.status === 'done' ? t.startedAt && t.endedAt && <span>{span(Date.parse(t.endedAt) - Date.parse(t.startedAt))}</span>
                          : t.plannedStart && t.plannedEnd && <span title={tr.planned}>{when(t.plannedStart, t.plannedEnd)}</span>}
                        {t.sprint && <span>{tr.sprint(t.sprint)}</span>}
                        {late > 0 && <span className="text-revise">{tr.late(span(late))}</span>}
                      </span>
                      {!['pending', 'ready', 'running', 'reviewing', 'done'].includes(t.status) && <span className="mt-2 block"><TaskPill status={t.status} /></span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

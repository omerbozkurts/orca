import { useState } from 'react';
import type { Agent, TaskView } from '@orca/shared';
import { Elapsed } from '../canvas/AgentNode.tsx';
import { Icon } from '../icons.tsx';
import { useStore } from '../store/workspace.ts';
import { tr } from '../tr.ts';

const tone: Partial<Record<TaskView['status'], string>> = {
  running: 'text-assign', revision: 'text-revise', waiting_approval: 'text-revise', done: 'text-deliver', failed: 'text-danger',
};

/** Görevleri üst göreve göre sıralar, derinliği girinti olur. */
function ordered(tasks: TaskView[], parent: string | null = null, depth = 0): { task: TaskView; depth: number }[] {
  return tasks.filter((t) => t.parentId === parent).flatMap((task) => [{ task, depth }, ...ordered(tasks, task.id, depth + 1)]);
}

/** Süren işin görevleri, liste ve bağımlılık olarak. */
export function Tasks({ agents }: { agents: Agent[] }) {
  const tasks = useStore((s) => s.view.tasks);
  const select = useStore((s) => s.select);
  const [open, setOpen] = useState<string | null>(null);
  const all = Object.values(tasks);
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  if (!all.length) return <p className="flex h-full items-center justify-center text-soft">{tr.tasksEmpty}</p>;

  const show = (id: string) => {
    setOpen(id);
    document.getElementById(`gorev-${id}`)?.focus();
  };
  const links = (title: string, list: TaskView[]) => list.length > 0 && (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <dt className="text-xs text-soft">{title}</dt>
      {list.map((t) => <dd key={t.id}><button type="button" className="text-left underline decoration-line underline-offset-4 hover:decoration-ink" onClick={() => show(t.id)}>{t.title}</button></dd>)}
    </div>
  );
  return (
    <ul className="h-full overflow-y-auto py-2" data-testid="tasks">
      {ordered(all).map(({ task: t, depth }) => (
        <li key={t.id} className={open === t.id ? 'bg-surface' : ''}>
          <button type="button" id={`gorev-${t.id}`} aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}
            className="grid w-full grid-cols-[minmax(0,1fr)_minmax(0,160px)_120px_48px] items-center gap-3 py-1.5 pr-4 text-left hover:bg-surface"
            style={{ paddingLeft: 16 + depth * 20 }}>
            <span className="truncate" title={t.title}>{t.title}</span>
            <span className="truncate text-soft">{name(t.agentId)}</span>
            <span className={tone[t.status] ?? 'text-soft'}>{tr.taskStatus[t.status]}</span>
            <span className="text-right text-soft"><Elapsed task={t} /></span>
          </button>
          {open === t.id && (
            <div className="space-y-2.5 pt-1.5 pr-4 pb-4" style={{ paddingLeft: 16 + depth * 20 }}>
              {t.goal !== t.title && <p className="max-w-prose whitespace-pre-wrap">{t.goal}</p>}
              {t.acceptanceCriteria.length > 0 && <ul aria-label={tr.criteria} className="max-w-prose list-disc space-y-0.5 pl-4 text-soft">{t.acceptanceCriteria.map((c) => <li key={c}>{c}</li>)}</ul>}
              <dl className="space-y-1.5">
                {links(tr.waitsFor, t.dependsOn.flatMap((d) => tasks[d] ?? []))}
                {links(tr.blocks, all.filter((x) => x.dependsOn.includes(t.id)))}
              </dl>
              <button type="button" className="btn flex items-center gap-1.5 py-1" onClick={() => select(t.agentId)}>{tr.showAgent(name(t.agentId))}<Icon name="chevron" size={12} /></button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

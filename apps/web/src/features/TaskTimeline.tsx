import { isTaskOver, type TaskView } from '@orca/shared';
import { useStore } from '../store/workspace.ts';
import { time, tr, when } from '../tr.ts';
import type { TaskListProps } from './Tasks.tsx';
import { agentLabel, ordered, taskTone } from './task-data.ts';

const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14_400, 28_800, 86_400, 604_800].map((s) => s * 1000);

/** Ekseni en çok altı parçaya bölen yuvarlak aralık. */
function ticks(from: number, to: number) {
  const step = STEPS.find((s) => (to - from) / s <= 6) ?? Math.ceil((to - from) / 6);
  const first = Math.ceil(from / step) * step;
  return Array.from({ length: Math.max(0, Math.floor((to - first) / step) + 1) }, (_, i) => first + i * step);
}

const real = (t: TaskView, now: number) => (t.startedAt ? { start: Date.parse(t.startedAt), end: t.endedAt ? Date.parse(t.endedAt) : now } : null);
const plan = (t: TaskView) => (t.plannedStart && t.plannedEnd && (t.startedAt || !isTaskOver(t.status)) ? { start: Date.parse(t.plannedStart), end: Date.parse(t.plannedEnd) } : null);

/** Planlanan süre çerçeve, gerçekleşen süre dolu çubuktur. */
export function TaskTimeline({ tasks, agents, roles, now, live }: TaskListProps) {
  const open = useStore((s) => s.task);
  const setTask = useStore((s) => s.setTask);
  const spans = tasks.flatMap((t) => [real(t, now) ?? [], plan(t) ?? []].flat());
  if (!spans.length) return <p className="flex h-full items-center justify-center px-6 text-center text-soft">{tr.timelineEmpty}</p>;
  const from = Math.min(...spans.map((s) => s.start));
  const to = Math.max(from + 1000, ...spans.map((s) => s.end), ...(live ? [now] : []));
  const at = (ms: number) => `${((ms - from) / (to - from)) * 100}%`;
  const marks = ticks(from, to);
  const place = (s: { start: number; end: number }) => ({ left: at(s.start), width: `max(3px, ${((s.end - s.start) / (to - from)) * 100}%)` });
  const row = 'grid grid-cols-[minmax(150px,230px)_minmax(0,1fr)] gap-3 pr-10 pl-4';
  const rows = tasks.some((t) => t.parentId === null) ? ordered(tasks) : tasks.map((task) => ({ task, depth: 0 }));
  const key = [['plan', 'h-3 w-5 rounded border border-control bg-ground'], ['real', 'h-2 w-5 rounded-sm bg-assign'], ...(live ? [['now', 'h-3 border-l border-accent']] : [])] as ['plan' | 'real' | 'now', string][];
  return (
    <div className="flex h-full flex-col">
    <ul className="flex gap-4 px-4 pb-1 text-xs text-soft">{key.map(([id, look]) => <li key={id} className="flex items-center gap-1.5"><i aria-hidden className={look} />{tr.timelineKey[id]}</li>)}</ul>
    <div className="min-h-0 flex-1 overflow-y-auto pb-3">
      <div aria-hidden className={`${row} sticky top-0 z-10 border-b border-line bg-surface text-xs text-soft`}>
        <span className="py-2">{tr.task}</span>
        <span className="relative">{marks.map((m) => <span key={m} className="absolute top-2 whitespace-nowrap tabular-nums" style={{ left: at(m) }}>{time(m, to - from < 600_000)}</span>)}</span>
      </div>
      <ul className="relative">
        <li aria-hidden className={`${row} pointer-events-none absolute inset-0`}><span /><span className="relative">
          {marks.map((m) => <i key={m} className="absolute inset-y-0 border-l border-rule" style={{ left: at(m) }} />)}
          {live && <i className="absolute inset-y-0 z-1 border-l border-accent" style={{ left: at(now) }} />}
        </span></li>
        {rows.map(({ task: t, depth }) => {
          const [done, planned] = [real(t, now), plan(t)];
          return (
            <li key={t.id}>
              <button type="button" id={`gorev-${t.id}`} aria-pressed={open === t.id} onClick={() => setTask(t.id)} className={`${row} w-full relative h-11 items-center text-left -outline-offset-2 hover:bg-ink/4 ${open === t.id ? 'bg-ink/6' : ''}`}>
                <span className="min-w-0" style={{ paddingLeft: depth * 12 }}>
                  <span className="block truncate" title={t.title}>{t.title}</span>
                  <span className="block truncate text-xs text-soft">{agentLabel(agents, roles, t.agentId).name}</span>
                </span>
                <span className="relative h-7">
                  {planned && <span className="absolute inset-y-1 rounded border border-control bg-ground" style={place(planned)} title={`${tr.planned}: ${when(t.plannedStart!, t.plannedEnd!)}`} />}
                  {done && <span className={`absolute inset-y-2 rounded-sm bg-current ${taskTone[t.status] ?? 'text-soft'}`} style={place(done)} />}
                  <span className="sr-only">{tr.taskStatus[t.status]}{planned && `, ${tr.planned}: ${when(t.plannedStart!, t.plannedEnd!)}`}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
    </div>
  );
}

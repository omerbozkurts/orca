import { useState } from 'react';
import { isRunOver, Method, type Agent, type Project, type Role, type TaskView, type Workspace } from '@orca/shared';
import { api } from '../api.ts';
import { Elapsed } from '../canvas/AgentNode.tsx';
import { Icon } from '../icons.tsx';
import { act, useStore } from '../store/workspace.ts';
import { span, tr, when } from '../tr.ts';
import { useRoles } from './OrgDialogs.tsx';
import { Tabs, tabPanel } from './Tabs.tsx';
import { TaskPill } from './TaskPill.tsx';
import { agentLabel, inProgress, lateBy, ordered, useNow } from './task-data.ts';
import { TaskBoard } from './TaskBoard.tsx';
import { TaskTimeline } from './TaskTimeline.tsx';

export interface TaskListProps { tasks: TaskView[]; agents: Agent[]; roles: Role[]; colors: Map<string, string>; now: number; live: boolean }

const MODE = 'orca-is-akisi';
const modes = ['board', 'list', 'timeline'] as const;
type Mode = (typeof modes)[number];
const NONE: Role[] = [];

/** Çalışma biçimi ve Kanban sınırı. Yeni biçim sıradaki planda, yeni sınır hemen geçerli olur. */
function MethodPicker({ project }: { project: Project }) {
  const busy = useStore((s) => Object.values(s.view.tasks).filter(inProgress).length);
  const save = (body: Parameters<typeof api.updateProject>[1]) => void act(() => api.updateProject(project.id, body));
  return (
    <div className="flex items-center gap-2">
      <label className="flex items-center gap-1.5"><span className="text-soft">{tr.method}</span>
        <select className="field" title={tr.methodHint[project.method]} value={project.method} onChange={(e) => save({ method: e.target.value as Method })}>
          {Method.options.map((m) => <option key={m} value={m}>{tr.methods[m]}</option>)}
        </select>
      </label>
      {project.method === 'kanban' && (
        <label className="flex items-center gap-1.5" title={tr.wipHint}><span className="text-soft tabular-nums">{tr.wip(busy)}</span>
          <select className="field" aria-label={tr.wipLimit} value={project.wipLimit} onChange={(e) => save({ wipLimit: Number(e.target.value) })}>
            {Array.from({ length: 20 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}

function TaskList({ tasks, agents, roles, now }: TaskListProps) {
  const open = useStore((s) => s.task);
  const setTask = useStore((s) => s.setTask);
  const row = 'grid grid-cols-[minmax(0,1fr)_minmax(0,170px)_136px_112px_52px] items-center gap-3 pr-4 max-md:grid-cols-[minmax(0,1fr)_auto] max-md:[&>:nth-child(n+4)]:hidden max-md:[&>:nth-child(2)]:hidden';
  // Süzülünce üst görev listede olmayabilir, o zaman girinti anlamsızdır.
  const rows = tasks.some((t) => t.parentId === null) ? ordered(tasks) : tasks.map((task) => ({ task, depth: 0 }));
  return (
    <div className="h-full overflow-y-auto pb-2">
      <div aria-hidden className={`${row} sticky top-0 z-1 border-b border-line bg-surface py-2 pl-4 text-xs text-soft`}>
        <span>{tr.task}</span><span>{tr.agentAndRole}</span><span>{tr.status}</span><span className="text-right">{tr.planned}</span><span className="text-right">{tr.duration}</span>
      </div>
      <ul>
        {rows.map(({ task: t, depth }) => {
          const { name, role } = agentLabel(agents, roles, t.agentId);
          const late = lateBy(t, now);
          return (
            <li key={t.id} className="border-b border-rule">
              <button type="button" id={`gorev-${t.id}`} aria-pressed={open === t.id} onClick={() => setTask(t.id)}
                className={`${row} min-h-11 w-full py-1 text-left -outline-offset-2 hover:bg-ground ${open === t.id ? 'bg-raised' : ''}`} style={{ paddingLeft: 16 + depth * 20 }}>
                <span className="truncate" title={t.title}>{t.title}{t.sprint && <span className="text-xs text-soft"> {tr.sprint(t.sprint)}</span>}</span>
                <span className="min-w-0"><span className="block truncate" title={name}>{name}</span>{role && <span className="block truncate text-xs text-soft" title={role}>{role}</span>}</span>
                <span><TaskPill status={t.status} /></span>
                <span className="text-right text-xs text-soft tabular-nums">{t.plannedStart && t.plannedEnd ? when(t.plannedStart, t.plannedEnd) : <span title={tr.unplanned}><span aria-hidden>–</span><span className="sr-only">{tr.unplanned}</span></span>}{late > 0 && <span className="block text-revise">{tr.late(span(late))}</span>}</span>
                <span className="text-right text-xs text-soft">{t.startedAt ? <Elapsed task={t} /> : <span aria-hidden>–</span>}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Süren işin görevleri: kim, hangi rolde, neyi, ne zaman yapacak. */
export function Tasks({ workspace: { agents, departments, project } }: { workspace: Workspace }) {
  const tasks = useStore((s) => s.view.tasks);
  const samples = useStore((s) => s.view.scheduleSamples);
  const live = useStore((s) => !!s.view.run && !isRunOver(s.view.run.status));
  const { data: roles = NONE } = useRoles();
  const [mode, setMode] = useState<Mode>(() => modes.find((m) => m === localStorage.getItem(MODE)) ?? 'board');
  const [agent, setAgent] = useState('');
  const [sprint, setSprint] = useState(0);
  const now = useNow();
  const all = Object.values(tasks);
  const working = agents.filter((a) => all.some((t) => t.agentId === a.id));
  const sprints = [...new Set(all.flatMap((t) => t.sprint ?? []))].sort((a, b) => a - b);
  // Yeni işte bulunmayan ajan veya sprint süzgeci yok sayılır.
  const byAgent = working.some((a) => a.id === agent) ? agent : '';
  const bySprint = sprints.includes(sprint) ? sprint : 0;
  const shown = all.filter((t) => (!byAgent || t.agentId === byAgent) && (!bySprint || t.sprint === bySprint));
  const props: TaskListProps = { tasks: shown, agents, roles, now, live, colors: new Map(departments.map((d) => [d.id, d.color])) };
  const View = { board: TaskBoard, list: TaskList, timeline: TaskTimeline }[mode];

  return (
    <div className="flex h-full flex-col" data-testid="tasks">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2">
        <Tabs id="akis" label={tr.workflowModes} items={modes.map((id) => ({ id, label: tr.workflowMode[id] }))} value={mode} onChange={(m) => { setMode(m); localStorage.setItem(MODE, m); }}
          className="flex h-8 rounded-md bg-raised p-0.5" item={(on) => `rounded px-2.5 py-0.5 ${on ? 'bg-surface font-medium' : 'text-soft hover:text-ink'}`} />
        {working.length > 1 && (
          <select className="field max-w-44" aria-label={tr.filterAgent} value={byAgent} onChange={(e) => setAgent(e.target.value)}>
            <option value="">{tr.allAgents}</option>{working.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}
        {sprints.length > 0 && (
          <select className="field" aria-label={tr.filterSprint} value={bySprint} onChange={(e) => setSprint(Number(e.target.value))}>
            <option value={0}>{tr.allSprints}</option>{sprints.map((s) => <option key={s} value={s}>{tr.sprint(s)}</option>)}
          </select>
        )}
        {!project.sample && <div className="ml-auto"><MethodPicker project={project} /></div>}
        {all.length > 0 && samples !== null && <p className={`text-xs text-soft ${project.sample ? 'ml-auto' : 'w-full'}`}>{project.sample ? tr.basisSample : tr.basis(samples)}</p>}
      </div>
      <div {...tabPanel('akis', mode)} className="min-h-0 flex-1">
        {all.length ? <View {...props} /> : (
          <div className="mx-auto flex h-full max-w-md flex-col justify-center gap-2 px-6 text-center">
            <p>{tr.tasksEmpty}</p>{!project.sample && <p className="text-soft">{tr.methodHint[project.method]}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

/** Seçili görevin sağ paneli. */
export function TaskPanel({ task, agents }: { task: TaskView; agents: Agent[] }) {
  const tasks = useStore((s) => s.view.tasks);
  const select = useStore((s) => s.select);
  const setTask = useStore((s) => s.setTask);
  const { data: roles = NONE } = useRoles();
  const now = useNow();
  const { agent, name, fullRole } = agentLabel(agents, roles, task.agentId);
  const late = lateBy(task, now);
  const show = (id: string) => {
    setTask(id);
    document.getElementById(`gorev-${id}`)?.focus();
  };
  const links = (title: string, list: TaskView[]) => list.length > 0 && (
    <div>
      <h3 className="text-xs text-soft">{title}</h3>
      <ul className="mt-0.5 space-y-1">{list.map((t) => <li key={t.id}><button type="button" className="text-left underline decoration-line underline-offset-4 hover:decoration-ink" onClick={() => show(t.id)}>{t.title}</button></li>)}</ul>
    </div>
  );
  const fact = (label: string, value: React.ReactNode) => <div className="grid grid-cols-[92px_minmax(0,1fr)] gap-2"><dt className="text-soft">{label}</dt><dd>{value}</dd></div>;
  return (
    <div className="space-y-4 p-4" data-testid="task-panel">
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-base font-semibold break-words">{task.title}</h2>
        <button type="button" aria-label={tr.close} onClick={() => setTask(null)} className="p-1 text-soft hover:text-ink"><Icon name="close" /></button>
      </div>
      <dl className="space-y-1.5">
        {fact(tr.status, <TaskPill status={task.status} />)}
        {fact(tr.agent, name)}
        {fullRole && fact(tr.role, fullRole)}
        {fact(tr.planned, <span className="tabular-nums">{task.plannedStart && task.plannedEnd ? when(task.plannedStart, task.plannedEnd) : tr.unplanned}{late > 0 && <span className="text-revise"> {tr.late(span(late))}</span>}</span>)}
        {task.startedAt && fact(tr.actual, <span className="tabular-nums">{when(task.startedAt, task.endedAt ?? undefined)}</span>)}
        {task.startedAt && fact(tr.duration, <Elapsed task={task} />)}
        {fact(tr.complexity, tr.points(task.complexity))}
        {task.sprint && fact(tr.sprintLabel, task.sprint)}
      </dl>
      {task.goal !== task.title && <p className="break-words whitespace-pre-wrap">{task.goal}</p>}
      {task.acceptanceCriteria.length > 0 && (
        <div><h3 className="text-xs text-soft">{tr.criteria}</h3><ul className="mt-0.5 list-disc space-y-0.5 pl-4">{task.acceptanceCriteria.map((c) => <li key={c}>{c}</li>)}</ul></div>
      )}
      {links(tr.partOf, tasks[task.parentId ?? ''] ? [tasks[task.parentId!]!] : [])}
      {links(tr.waitsFor, task.dependsOn.flatMap((d) => tasks[d] ?? []))}
      {links(tr.blocks, Object.values(tasks).filter((x) => x.dependsOn.includes(task.id)))}
      {agent && <button type="button" className="btn flex items-center gap-1.5" onClick={() => select(agent.id)}>{tr.showAgent(name)}<Icon name="chevron" size={12} /></button>}
    </div>
  );
}

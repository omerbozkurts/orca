import { isRunOver, type Lang, type Project, type RunStatus, type TaskStatus, type TaskView } from '@orca/shared';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { changeLanguage, language } from '../lang.ts';
import { Logo, Wordmark } from '../Logo.tsx';
import { act, useStore } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import { Tabs } from './Tabs.tsx';
import { taskTone } from './task-data.ts';

const flipTheme = () => {
  const { dataset } = document.documentElement;
  dataset.theme = dataset.theme === 'light' ? 'dark' : 'light';
  localStorage.setItem('orca-theme', dataset.theme);
};

const LANGUAGES: { id: Lang; name: string }[] = [{ id: 'tr', name: 'Türkçe' }, { id: 'en', name: 'English' }];

const switchLanguage = (next: Lang) => act(async () => {
  if (next === language) return;
  // Sunucu da dili bilmeli: ajan adlarını ve ajanların yazdığı dili o belirler.
  await api.saveSettings({ ...await api.settings(), language: next });
  changeLanguage(next);
});

/** Dili anlamayan da bulabilsin diye adlar kendi dillerinde yazılır. */
const LanguageSwitch = () => (
  <span role="group" aria-label="Dil / Language" className="flex shrink-0">
    {LANGUAGES.map(({ id, name }) => (
      <button key={id} type="button" lang={id} title={name} aria-label={`${id.toUpperCase()}, ${name}`} aria-pressed={id === language} onClick={() => void switchLanguage(id)}
        className={`icon-btn text-xs ${id === language ? 'bg-ink/8 font-semibold text-ink' : ''}`}>{id.toUpperCase()}</button>
    ))}
  </span>
);

interface HeaderProps {
  projects: Project[];
  active: string | null;
  onSelect: (id: string | null) => void;
  onClose: (id: string) => void;
  onConnections: () => void;
  onSettings: () => void;
}

export function Header({ projects, active, onSelect, onClose, onConnections, onSettings }: HeaderProps) {
  return (
    <header className="flex h-12 items-center">
      <span className="flex shrink-0 items-center gap-2.5 px-4 lg:w-[236px]"><Logo /><span className="max-sm:hidden"><Wordmark /></span></span>
      <nav aria-label={tr.recent} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" data-testid="project-tabs">
        {projects.map((p) => (
          <span key={p.id} className={`flex h-8 shrink-0 items-center rounded-md ${p.id === active ? 'bg-ink/8 font-medium' : 'text-soft hover:bg-ink/5 hover:text-ink'}`}>
            <button type="button" title={p.path} aria-current={p.id === active ? 'page' : undefined} onClick={() => onSelect(p.id)} className="h-full max-w-56 truncate pl-3 max-sm:max-w-32">{p.name}</button>
            <button type="button" aria-label={tr.closeProject(p.name)} onClick={() => onClose(p.id)} className="px-2 text-soft hover:text-ink"><Icon name="close" size={14} /></button>
          </span>
        ))}
        <button type="button" aria-label={tr.addProject} title={tr.addProject} aria-current={active === null ? 'page' : undefined} onClick={() => onSelect(null)} className="icon-btn"><Icon name="plus" /></button>
      </nav>
      <div className="flex items-center gap-1 px-3">
        <LanguageSwitch />
        <button type="button" onClick={onConnections} className="icon-btn px-2" aria-label={tr.connections}><Icon name="plug" /><span className="max-md:hidden">{tr.connections}</span></button>
        <button type="button" className="icon-btn" aria-label={tr.settings} title={tr.settings} onClick={onSettings}><Icon name="sliders" /></button>
        <button type="button" className="icon-btn" aria-label={tr.theme} title={tr.theme} onClick={flipTheme}><Icon name="theme" /></button>
      </div>
    </header>
  );
}

const stripTone: Partial<Record<TaskStatus, string>> = { ...taskTone, waiting_children: 'text-assign opacity-45' };

/** Görev şeridi: her görev bir parça, rengi durumu. İşin neresinde olunduğu tek bakışta okunur. */
const Strip = ({ tasks }: { tasks: TaskView[] }) => (
  <span aria-hidden className="flex w-40 gap-0.5 max-sm:hidden" data-testid="strip">
    {tasks.map((t) => <i key={t.id} title={`${t.title}: ${tr.taskStatus[t.status]}`} className={`h-2 min-w-0 flex-1 rounded-[2px] transition-colors ${stripTone[t.status] ? `bg-current ${stripTone[t.status]}` : 'bg-control'}`} />)}
  </span>
);

const runTone = (status: RunStatus) => (status === 'completed' ? 'text-deliver' : status === 'failed' ? 'text-danger' : status === 'cancelled' ? 'text-soft'
  : status === 'paused' || status.startsWith('awaiting') ? 'text-revise' : 'text-assign');

/** Yaprağın başlığı: iş, durumu, sıradaki eylem ve görünüm sekmeleri. */
export function RunBar({ project, onDrawer }: { project: Project; onDrawer: (which: 'files' | 'panel') => void }) {
  const { sample, name } = project;
  const { run, tasks } = useStore((s) => s.view);
  const approvals = useStore((s) => s.view.approvals.length);
  const last = useStore((s) => s.view.log.at(-1)?.text);
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const all = Object.values(tasks);
  const paused = run?.status === 'paused';
  return (
    <div className="shrink-0 border-b border-line">
      <div className="flex h-12 items-center gap-3 pr-2 pl-4 max-lg:pl-2">
        <button type="button" className="icon-btn lg:hidden" aria-label={tr.files} title={tr.files} onClick={() => onDrawer('files')}><Icon name="folder" /></button>
        <h1 className="min-w-0 truncate text-base font-semibold" title={run?.request}>{run?.request ?? name}</h1>
        {run && <span data-testid="run-status" aria-live="polite" className={`pill ${runTone(run.status)}`}>{tr.runStatus[run.status]}</span>}
        {sample && <span className="shrink-0 text-xs text-soft max-md:hidden">{tr.simulation}</span>}
        <span className="flex-1" />
        {all.length > 0 && <><Strip tasks={all} /><span className="text-xs whitespace-nowrap text-soft tabular-nums">{tr.tasksDone(all.filter((t) => t.status === 'done').length, all.length)}</span></>}
        <span className="flex">
          {run && !isRunOver(run.status) && (
            <>
              <button type="button" className="icon-btn" aria-label={paused ? tr.resume : tr.pause} title={paused ? tr.resume : tr.pause}
                onClick={() => void act(() => api.control(run.id, paused ? 'resume' : 'pause'))}><Icon name={paused ? 'play' : 'pause'} /></button>
              <button type="button" className="icon-btn" aria-label={tr.cancel} title={tr.cancel} onClick={() => void act(() => api.control(run.id, 'cancel'))}><Icon name="stop" /></button>
            </>
          )}
          <button type="button" className="icon-btn lg:hidden" aria-label={tr.overview} title={tr.overview} onClick={() => onDrawer('panel')}><Icon name="layers" /></button>
        </span>
      </div>
      <div className="flex h-9 items-stretch gap-6 px-4">
        <Tabs id="gorunum" label={tr.viewsLabel} items={(sample ? ['team', 'tasks', 'code', 'history'] as const : ['team', 'tasks', 'code', 'changes', 'history'] as const).map((id) => ({ id, label: tr.views[id] }))}
          value={sample && tab === 'changes' ? 'team' : tab} onChange={setTab}
          className="flex gap-5 max-sm:gap-4" item={(on) => `-mb-px border-b-2 whitespace-nowrap ${on ? 'border-accent font-semibold' : 'border-transparent text-soft hover:text-ink'}`} />
        <p className="flex min-w-0 flex-1 items-center justify-end gap-3 text-xs text-soft max-md:hidden">
          {last && <span className="truncate">{tr.lastEvent(last)}</span>}
          <span className={`shrink-0 ${approvals ? 'font-semibold text-revise' : ''}`}>{tr.pendingApprovals(approvals)}</span>
        </p>
      </div>
    </div>
  );
}

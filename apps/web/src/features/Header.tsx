import { isRunOver, type Project } from '@orca/shared';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { act, useStore } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import { Tabs } from './Tabs.tsx';

const flipTheme = () => {
  const { dataset } = document.documentElement;
  dataset.theme = dataset.theme === 'light' ? 'dark' : 'light';
  localStorage.setItem('orca-theme', dataset.theme);
};
const iconButton = 'rounded-md p-1.5 text-soft hover:bg-raised hover:text-ink';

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
    <header className="flex h-11 items-stretch border-b border-line bg-surface">
      <span className="flex items-center px-4 text-base font-bold">Orca</span>
      <nav aria-label={tr.recent} className="flex min-w-0 flex-1 overflow-x-auto" data-testid="project-tabs">
        {projects.map((p) => (
          <span key={p.id} className={`flex shrink-0 items-center border-x ${p.id === active ? 'border-line bg-ground' : 'border-transparent text-soft hover:text-ink'}`}>
            <button type="button" title={p.path} aria-current={p.id === active ? 'page' : undefined} onClick={() => onSelect(p.id)} className="h-full max-w-56 truncate pl-4">{p.name}</button>
            <button type="button" aria-label={tr.closeProject(p.name)} onClick={() => onClose(p.id)} className="px-2.5 text-soft hover:text-ink"><Icon name="close" size={13} /></button>
          </span>
        ))}
        <button type="button" aria-label={tr.addProject} title={tr.addProject} aria-current={active === null ? 'page' : undefined} onClick={() => onSelect(null)} className="px-3 text-soft hover:text-ink"><Icon name="plus" /></button>
      </nav>
      <div className="flex items-center gap-1 px-3">
        <button type="button" onClick={onConnections} className={`${iconButton} flex items-center gap-1.5`}><Icon name="plug" />{tr.connections}</button>
        <button type="button" className={iconButton} aria-label={tr.settings} title={tr.settings} onClick={onSettings}><Icon name="sliders" size={18} /></button>
        <button type="button" className={iconButton} aria-label={tr.theme} title={tr.theme} onClick={flipTheme}><Icon name="theme" size={18} /></button>
      </div>
    </header>
  );
}

export function RunBar({ sample }: { sample: boolean }) {
  const { run, tasks } = useStore((s) => s.view);
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const all = Object.values(tasks);
  const paused = run?.status === 'paused';
  return (
    <div className="flex h-10 shrink-0 items-center gap-3 border-b border-line bg-surface px-3">
      <Tabs id="gorunum" label={tr.viewsLabel} items={(sample ? ['team', 'tasks', 'code', 'history'] as const : ['team', 'tasks', 'code', 'changes', 'history'] as const).map((id) => ({ id, label: tr.views[id] }))}
        value={sample && tab === 'changes' ? 'team' : tab} onChange={setTab}
        className="flex rounded-md bg-raised p-0.5" item={(on) => `rounded px-2.5 py-0.5 ${on ? 'bg-ground font-semibold' : 'text-soft hover:text-ink'}`} />
      <span className="min-w-0 flex-1 truncate text-soft" title={run?.request}>{run?.request}</span>
      {sample && <span className="rounded border border-line px-1.5 py-0.5 text-xs text-soft">{tr.simulation}</span>}
      {run && (
        <>
          <span data-testid="run-status" aria-live="polite" className="font-semibold whitespace-nowrap">{tr.runStatus[run.status]}</span>
          <span className="whitespace-nowrap text-soft tabular-nums">{tr.tasksDone(all.filter((t) => t.status === 'done').length, all.length)}</span>
        </>
      )}
      {run && !isRunOver(run.status) && (
        <div className="flex">
          <button type="button" className={iconButton} aria-label={paused ? tr.resume : tr.pause} title={paused ? tr.resume : tr.pause}
            onClick={() => void act(() => api.control(run.id, paused ? 'resume' : 'pause'))}><Icon name={paused ? 'play' : 'pause'} size={18} /></button>
          <button type="button" className={iconButton} aria-label={tr.cancel} title={tr.cancel} onClick={() => void act(() => api.control(run.id, 'cancel'))}><Icon name="stop" size={18} /></button>
        </div>
      )}
    </div>
  );
}

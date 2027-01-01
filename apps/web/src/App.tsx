import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Agent, Project, Workspace } from '@orca/shared';
import { api, openSession } from './api.ts';
import { HandoffCard } from './canvas/HandoffCard.tsx';
import { OrgCanvas } from './canvas/OrgCanvas.tsx';
import { AgentPanel } from './features/AgentPanel.tsx';
import { Chat } from './features/Chat.tsx';
import { CodeView } from './features/CodeView.tsx';
import { Changes } from './features/Changes.tsx';
import { Connections } from './features/Connections.tsx';
import { ContextOverview } from './features/ContextPanel.tsx';
import { Boundary } from './features/Boundary.tsx';
import { FileTree } from './features/FileTree.tsx';
import { Header, RunBar } from './features/Header.tsx';
import { History, ReplayPanel } from './features/History.tsx';
import { LaunchControls } from './features/Launch.tsx';
import { ModelOverview } from './features/Models.tsx';
import { OrgDialogs } from './features/OrgDialogs.tsx';
import { ProjectPicker } from './features/ProjectPicker.tsx';
import { SettingsDialog } from './features/Settings.tsx';
import { Tabs, tabPanel } from './features/Tabs.tsx';
import { TaskPanel, Tasks } from './features/Tasks.tsx';
import { Icon } from './icons.tsx';
import { changeLanguage } from './lang.ts';
import { act, useStore } from './store/workspace.ts';
import { tr } from './tr.ts';

function Notices({ agents }: { agents: Agent[] }) {
  const silent = useStore((s) => s.view.silent);
  const run = useStore((s) => s.view.run?.id);
  const connected = useStore((s) => s.connected);
  const error = useStore((s) => s.error);
  const setError = useStore((s) => s.setError);
  // İlk bağlantı kurulurken kopma uyarısı gösterilmez.
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(!connected), connected ? 0 : 1000);
    return () => clearTimeout(timer);
  }, [connected]);
  return (
    <div role="status">
      {!connected && late && <p className="bg-raised px-4 py-1.5">{tr.reconnecting}</p>}
      {run && Object.entries(silent).map(([id, minutes]) => (
        <p key={id} className="flex items-center gap-3 bg-revise/10 px-4 py-1.5">
          {tr.silent(agents.find((a) => a.id === id)?.name ?? id, minutes)}
          <button type="button" className="underline" onClick={() => void act(() => api.control(run, 'pause'))}>{tr.pause}</button>
        </p>
      ))}
      {error && (
        <p className="flex items-center gap-3 bg-danger/10 px-4 py-1.5">
          {error}<button type="button" aria-label={tr.close} onClick={() => setError(null)}><Icon name="close" size={14} /></button>
        </p>
      )}
    </div>
  );
}

const MIN = 140;
/** Sohbetin üst kenarı fareyle veya ok tuşlarıyla sürüklenir. */
function useChatHeight() {
  const [height, setHeight] = useState(() => Number(localStorage.getItem('orca-chat')) || 230);
  const drag = useRef<{ y: number; height: number } | null>(null);
  const change = (next: number) => {
    const value = Math.round(Math.max(MIN, Math.min(next, innerHeight * 0.6)));
    setHeight(value);
    localStorage.setItem('orca-chat', String(value));
  };
  const handle = {
    onPointerDown: (e: PointerEvent) => { drag.current = { y: e.clientY, height }; e.currentTarget.setPointerCapture(e.pointerId); },
    onPointerMove: (e: PointerEvent) => { if (drag.current) change(drag.current.height + drag.current.y - e.clientY); },
    onPointerUp: () => { drag.current = null; },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowUp') change(height + 20);
      if (e.key === 'ArrowDown') change(height - 20);
    },
  };
  return { height, handle };
}

function Overview({ workspace }: { workspace: Workspace }) {
  const [tab, setTab] = useState<'models' | 'tokens'>('models');
  const { agents, project } = workspace;
  return (
    <>
      <Tabs id="ozet" label={tr.overview} items={[{ id: 'models', label: tr.modelsTab }, { id: 'tokens', label: tr.tokensTab }]} value={tab} onChange={setTab}
        className="flex h-12 items-stretch gap-4 border-b border-line px-4" item={(on) => `-mb-px border-b-2 ${on ? 'border-accent font-semibold' : 'border-transparent text-soft hover:text-ink'}`} />
      <div {...tabPanel('ozet', tab)} className={tab === 'models' ? 'px-2 py-3' : 'p-4'}>{tab === 'models' ? <ModelOverview agents={agents} departments={workspace.departments} /> : <ContextOverview projectId={project.id} agents={agents} />}</div>
    </>
  );
}

function WorkspaceView({ workspace }: { workspace: Workspace }) {
  const { agents, project } = workspace;
  const connect = useStore((s) => s.connect);
  const setTeam = useStore((s) => s.setTeam);
  const selected = useStore((s) => s.selected);
  const picked = useStore((s) => s.tab);
  const tab = project.sample && picked === 'changes' ? 'team' : picked;
  const replay = useStore((s) => s.replay);
  const files = useStore((s) => s.files);
  const aiFiles = useStore((s) => s.view.aiFiles);
  const status = useStore((s) => s.view.run?.status);
  const orgSeq = useStore((s) => s.view.orgSeq);
  const client = useQueryClient();
  const { height, handle } = useChatHeight();
  // Ekip değişince çalışma alanı yeniden okunur ama bağlantı ve seçim korunur.
  const [afterSeq] = useState(workspace.afterSeq);
  useEffect(() => connect(project.id, afterSeq), [connect, project.id, afterSeq]);
  useEffect(() => setTeam(agents), [setTeam, agents]);
  useEffect(() => {
    void client.invalidateQueries({ queryKey: ['files', project.id] });
    void client.invalidateQueries({ queryKey: ['file', project.id] });
    void client.invalidateQueries({ queryKey: ['git', project.id] });
    void client.invalidateQueries({ queryKey: ['launch', project.id] });
    // Süren işte dosyalar ajanın kopyasından gelir, bu yüzden ajanın her yazması da yeniler.
  }, [client, files, aiFiles, status, project.id]);
  // Sunucu kapalıyken başarısız olan istekler bağlantı gelince yenilenir.
  const online = useStore((s) => s.connected);
  useEffect(() => {
    if (online) void client.refetchQueries({ type: 'active', predicate: (q) => q.state.status === 'error' || q.state.fetchFailureCount > 0 });
  }, [client, online]);
  useEffect(() => {
    if (orgSeq) void client.invalidateQueries({ queryKey: ['workspace', project.id] });
  }, [client, orgSeq, project.id]);
  const agent = agents.find((a) => a.id === selected);
  const task = useStore((s) => (s.task ? s.view.tasks[s.task] : undefined));
  // Dar pencerede dosyalar ve sağ panel çekmeceye dönüşür.
  const [drawer, setDrawer] = useState<'files' | 'panel' | null>(null);
  const select = useStore((s) => s.select);
  const setTask = useStore((s) => s.setTask);
  const detail = tab === 'tasks' && task ? task.id : selected;
  const [shown, setShown] = useState(detail);
  if (detail !== shown) {
    setShown(detail);
    setDrawer(detail ? 'panel' : null);
  }
  const closeDrawer = () => {
    if (drawer === 'panel') { setTask(null); select(null); }
    setDrawer(null);
  };

  return (
    <>
      <div className="grid min-h-0 lg:grid-cols-[236px_minmax(0,1fr)]">
        <FileTree projectId={project.id} agents={agents} open={drawer === 'files'}>
          {!project.sample && <LaunchControls projectId={project.id} />}
        </FileTree>
        <div className="grid min-h-0 min-w-0 overflow-hidden border-line bg-surface max-lg:border-t lg:mr-2 lg:mb-2 lg:grid-cols-[minmax(0,1fr)_320px] lg:rounded-xl lg:border">
        <div className="flex min-h-0 min-w-0 flex-col">
          <RunBar project={project} onDrawer={setDrawer} />
          <Notices agents={agents} />
          <main className="relative min-h-0 flex-1">
            <div {...tabPanel('gorunum', tab)} className="h-full">
              <Boundary key={tab}>
                {tab === 'code' ? <CodeView projectId={project.id} agents={agents} /> : tab === 'changes' ? <Changes /> : tab === 'tasks' ? <Tasks workspace={workspace} />
                  : tab === 'history' ? <History project={project} /> : <OrgCanvas workspace={workspace} />}
              </Boundary>
            </div>
          </main>
          <div role="separator" aria-orientation="horizontal" aria-label={tr.resizeChat} aria-valuenow={height} aria-valuemin={MIN} tabIndex={0} {...handle}
            className="relative z-1 -mb-1.5 h-1.5 shrink-0 cursor-row-resize touch-none border-t border-line transition-colors hover:bg-raised" />
          <div className="shrink-0" style={{ height }}><Chat project={project} agents={agents} /></div>
        </div>
        {/* Panel ayrı katmandadır. Olmazsa her hüzme karesinde panel de boyanır ve 50 ajanda kare hızı 45'e düşer. */}
        <aside className={`overflow-y-auto border-line bg-surface will-change-transform max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-30 max-lg:w-80 lg:border-l ${drawer === 'panel' ? '' : 'max-lg:hidden'}`}>
          {tab === 'history' && replay ? <ReplayPanel replay={replay} /> : tab === 'tasks' && task ? <TaskPanel task={task} agents={agents} /> : agent ? <AgentPanel key={agent.id} agent={agent} workspace={workspace} /> : <Overview workspace={workspace} />}
        </aside>
        </div>
        {drawer && <button type="button" aria-label={tr.close} className="fixed inset-0 z-20 bg-black/40 lg:hidden" onClick={closeDrawer} />}
      </div>
      <HandoffCard agents={agents} />
      <OrgDialogs workspace={workspace} />
    </>
  );
}

function ProjectWorkspace({ id }: { id: string }) {
  const { data, isError, refetch } = useQuery({ queryKey: ['workspace', id], queryFn: () => api.workspace(id) });
  if (data) return <WorkspaceView workspace={data} />;
  return <Status failed={isError} retry={() => void refetch()} />;
}

function Status({ failed, retry }: { failed: boolean; retry: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-soft" role="status">
      <p>{failed ? tr.loadFailed : tr.loading}</p>
      {failed && <button type="button" className="btn" onClick={retry}>{tr.retry}</button>}
    </div>
  );
}

const LAST = 'orca-project';

function Shell({ projects }: { projects: Project[] }) {
  const client = useQueryClient();
  const open = projects.filter((p) => p.open);
  const [active, setActive] = useState<string | null>(() => localStorage.getItem(LAST) ?? open[0]?.id ?? null);
  const [connections, setConnections] = useState(false);
  const [settings, setSettings] = useState(false);
  const current = open.find((p) => p.id === active) ?? null;

  const select = (id: string | null) => {
    setActive(id);
    if (id) localStorage.setItem(LAST, id);
  };
  const reload = () => client.invalidateQueries({ queryKey: ['projects'] });
  const close = (id: string) => void act(async () => {
    await api.closeProject(id);
    const i = open.findIndex((p) => p.id === id);
    if (id === active) select((open[i + 1] ?? open[i - 1])?.id ?? null);
    await reload();
  });
  const opened = async (p: Project) => {
    await reload();
    select(p.id);
  };

  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
      <Header projects={open} active={current?.id ?? null} onSelect={select} onClose={close} onConnections={() => setConnections(true)} onSettings={() => setSettings(true)} />
      {current ? <ProjectWorkspace key={current.id} id={current.id} /> : <ProjectPicker projects={projects} onOpen={(p) => void opened(p)} />}
      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
      {connections && <Connections onClose={() => setConnections(false)} />}
    </div>
  );
}

export function App() {
  const { data, isError, refetch } = useQuery({
    queryKey: ['projects'],
    queryFn: async () => {
      await openSession();
      const [projects, settings] = await Promise.all([api.projects(), api.settings()]);
      changeLanguage(settings.language);
      return projects;
    },
  });
  return data ? <Shell projects={data} /> : <Status failed={isError} retry={() => void refetch()} />;
}

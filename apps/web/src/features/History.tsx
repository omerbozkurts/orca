import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { locale, type Project, type RunHistory, type RunSummary, type Workspace } from '@orca/shared';
import { api } from '../api.ts';
import { HandoffCard } from '../canvas/HandoffCard.tsx';
import { OrgCanvas } from '../canvas/OrgCanvas.tsx';
import { Icon } from '../icons.tsx';
import { usePlayer } from '../store/player.ts';
import { act, live, makeStore, StoreContext, useStore, useStoreApi, type Replay } from '../store/workspace.ts';
import { clock, span, tokens, tr } from '../tr.ts';
import { ActivityTab, TaskTab } from './AgentPanel.tsx';

const tone: Partial<Record<RunSummary['status'], string>> = { completed: 'text-deliver', failed: 'text-danger', cancelled: 'text-soft' };
const day = (iso: string) => new Date(iso).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const facts = (r: RunSummary) => [
  r.tasks.total > 0 && tr.tasksDone(r.tasks.done, r.tasks.total), r.endedAt && span(Date.parse(r.endedAt) - Date.parse(r.createdAt)),
  r.tokens > 0 && tr.tokenCount(tokens(r.tokens)), r.costUsd > 0 && tr.cost(r.costUsd),
].filter(Boolean).join(', ');

function List({ project }: { project: Project }) {
  const run = useStore((s) => s.view.run);
  const { data, error, refetch } = useQuery({ queryKey: ['runs', project.id, run?.id, run?.status], queryFn: () => api.runs(project.id), placeholderData: (old) => old });
  const [busy, setBusy] = useState<string | null>(null);
  const play = async (id: string) => {
    setBusy(id);
    await act(async () => {
      const history = await api.history(id);
      live.setState({ replay: { store: makeStore(true), history } });
    });
    setBusy(null);
  };
  if (!data?.length) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-soft">
        <p>{error ? error.message : data ? tr.historyEmpty : tr.historyLoading}</p>
        {error && <button type="button" className="btn" onClick={() => void refetch()}>{tr.retry}</button>}
      </div>
    );
  }
  return (
    <ul className="h-full overflow-y-auto" data-testid="history">
      {data.map((r) => (
        <li key={r.id} className="flex items-center gap-4 border-b border-rule px-4 py-2 hover:bg-ground">
          <div className="min-w-0 flex-1">
            <p className="truncate" title={r.request}>{r.request}</p>
            <p className="text-xs text-soft">{day(r.createdAt)}{facts(r) && `, ${facts(r)}`}</p>
          </div>
          <span className={`pill ${tone[r.status] ?? 'text-revise'}`}>{tr.runStatus[r.status]}</span>
          <button type="button" className="btn flex items-center gap-1.5" aria-label={tr.playRun(r.request)} disabled={busy !== null} onClick={() => void play(r.id)}><Icon name="play" size={14} />{tr.play}</button>
        </li>
      ))}
    </ul>
  );
}

/** İşin o anındaki ekip: sonradan katılan ajan, katıldığı olaya kadar görünmez. */
function useCast({ events, agents, departments }: RunHistory, project: Project): Workspace {
  const until = useStore((s) => s.view.orgSeq);
  return useMemo(() => {
    const born = new Map(events.flatMap((e) => (e.type === 'agent.created' && e.agentId ? [[e.agentId, e.seq] as const] : [])));
    const all = new Map(agents.map((a) => [a.id, a]));
    const here = agents.filter((a) => (born.get(a.id) ?? 0) <= until);
    const ids = new Set(here.map((a) => a.id));
    const boss = (id: string | null) => {
      let at = id;
      while (at && !ids.has(at)) at = all.get(at)?.managerId ?? null;
      return at;
    };
    return { project, departments, agents: here.map((a) => ({ ...a, managerId: boss(a.managerId) })), afterSeq: 0 };
  }, [events, agents, departments, project, until]);
}

function Player({ history, project }: { history: RunHistory; project: Project }) {
  const store = useStoreApi();
  const cast = useCast(history, project);
  const player = usePlayer(store, history.events);
  const status = useStore((s) => s.view.run?.status);
  useEffect(() => store.getState().setTeam(cast.agents), [store, cast]);
  const iconButton = 'rounded-md p-1.5 text-soft hover:bg-raised hover:text-ink';
  return (
    <div className="flex h-full flex-col" data-testid="replay">
      <div className="flex items-center gap-3 border-b border-line px-3 py-1.5">
        <button type="button" className={iconButton} aria-label={tr.backToHistory} title={tr.backToHistory} onClick={() => live.setState({ replay: null })}><span className="block rotate-180"><Icon name="chevron" size={18} /></span></button>
        <p className="min-w-0 flex-1 truncate" title={history.summary.request}>{history.summary.request}</p>
        <span className="text-soft">{tr.replaying}</span>
        {status && <span className="font-semibold" data-testid="replay-status">{tr.runStatus[status]}</span>}
      </div>
      <div className="min-h-0 flex-1" data-paused={!player.playing} style={{ '--speed': player.speed } as CSSProperties}><OrgCanvas workspace={cast} /></div>
      <div className="flex items-center gap-3 border-t border-line bg-surface px-3 py-2">
        <button type="button" className={iconButton} aria-label={player.playing ? tr.pausePlay : tr.play} title={player.playing ? tr.pausePlay : tr.play} onClick={player.toggle}><Icon name={player.playing ? 'pause' : 'play'} size={18} /></button>
        <input type="range" className="min-w-0 flex-1 accent-accent" min={0} max={Math.ceil(player.length / 100) * 100} step={100} value={player.time} aria-label={tr.timeline}
          aria-valuetext={`${clock(player.time)} / ${clock(player.length)}`} onChange={(e) => player.seek(Number(e.target.value))} />
        <span className="text-xs text-soft tabular-nums">{clock(player.time)} / {clock(player.length)}</span>
        <select className="field" aria-label={tr.speed} value={player.speed} onChange={(e) => player.setSpeed(Number(e.target.value))}>
          {[1, 2, 4, 8].map((s) => <option key={s} value={s}>{s}x</option>)}
        </select>
      </div>
      <HandoffCard agents={history.agents} />
    </div>
  );
}

export function History({ project }: { project: Project }) {
  const replay = useStore((s) => s.replay);
  if (!replay) return <List project={project} />;
  return <StoreContext.Provider value={replay.store}><Player key={replay.history.summary.id} history={replay.history} project={project} /></StoreContext.Provider>;
}

function Details({ history: { summary, agents } }: { history: RunHistory }) {
  const selected = useStore((s) => s.selected);
  const select = useStore((s) => s.select);
  const messages = useStore((s) => s.view.messages);
  const agent = agents.find((a) => a.id === selected);
  if (agent) {
    return (
      <div className="space-y-5 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">{agent.name}</h2>
          <button type="button" aria-label={tr.close} onClick={() => select(null)} className="p-1 text-soft hover:text-ink"><Icon name="close" /></button>
        </div>
        <TaskTab agent={agent} />
        <ActivityTab agent={agent} />
      </div>
    );
  }
  return (
    <div className="space-y-4 p-4">
      <div>
        <h2 className="text-base font-semibold break-words">{summary.request}</h2>
        <p className="mt-1 text-soft">{day(summary.createdAt)}{facts(summary) && `, ${facts(summary)}`}</p>
      </div>
      {messages.length === 0 && <p className="text-soft">{tr.replayHint}</p>}
      <ol className="space-y-3">
        {messages.map((m) => (
          <li key={m.id}>
            <p className="text-xs text-soft">{m.author === 'user' ? tr.you : agents.find((a) => a.id === m.agentId)?.name ?? 'Orca'}</p>
            <p className="break-words whitespace-pre-wrap">{m.content}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Tekrar oynatılan işin sağ paneli. */
export const ReplayPanel = ({ replay }: { replay: Replay }) => (
  <StoreContext.Provider value={replay.store}><Details history={replay.history} /></StoreContext.Provider>
);

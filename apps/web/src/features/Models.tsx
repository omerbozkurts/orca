import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { agentState, type Agent, type AgentModel, type Department } from '@orca/shared';
import { api } from '../api.ts';
import { Icon, statusColor } from '../icons.tsx';
import { act, useAgentModel, useStore } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import { Lock } from './Lock.tsx';

const MANUAL = '\0manual';

export const useConnections = () => useQuery({ queryKey: ['connections'], queryFn: api.connections });
export const useModels = (connectionId: string | null) => useQuery({
  queryKey: ['models', connectionId], queryFn: () => api.models(connectionId!), enabled: !!connectionId, retry: false, staleTime: 10 * 60_000,
});

export function ModelPicker({ agent }: { agent: Agent }) {
  const current = useAgentModel(agent);
  // Araç değişince seçim, yeni araçtan bir model seçilene kadar kaydedilmez.
  const [draft, setDraft] = useState<string | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  const connectionId = draft ?? current.connectionId;
  const { data: connections = [] } = useConnections();
  const { data: models, error, isFetching } = useModels(connectionId);
  const model = draft && draft !== current.connectionId ? '' : current.model;

  const save = (choice: string) => {
    if (!connectionId || !choice.trim()) return;
    void act(async () => {
      await api.setModel(agent.id, { connectionId, model: choice.trim() });
      setDraft(null);
      setManual(null);
    });
  };
  const typing = manual !== null || (!isFetching && models?.length === 0);

  return (
    <div>
      <div className="grid grid-cols-2 gap-1.5">
        <select className="field" aria-label={`${agent.name}: ${tr.tool}`} value={connectionId ?? ''} onChange={(e) => { setDraft(e.target.value); setManual(null); }}>
          {connections.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        {typing ? (
          <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); save(manual ?? model); }}>
            <input className="field flex-1" aria-label={`${agent.name}: ${tr.typeModel}`} placeholder={tr.typeModel} value={manual ?? model} onChange={(e) => setManual(e.target.value)} />
            <button className="btn px-2">{tr.save}</button>
          </form>
        ) : (
          <select className="field" aria-label={`${agent.name}: ${tr.pickModel}`} value={model} disabled={!models && isFetching}
            onChange={(e) => (e.target.value === MANUAL ? setManual(model) : save(e.target.value))}>
            {!model && <option value="">{isFetching ? tr.loadingModels : tr.pickModel}</option>}
            {model && !models?.some((m) => m.id === model) && <option value={model}>{model}</option>}
            {models?.map((m) => <option key={m.id} value={m.id} title={m.note}>{m.name}</option>)}
            <option value={MANUAL}>{tr.manual}</option>
          </select>
        )}
      </div>
      {error && <p className="mt-1 text-xs text-danger">{error.message}</p>}
    </div>
  );
}

export const below = (id: string, agents: Agent[]): Agent[] =>
  agents.filter((a) => a.managerId === id).flatMap((a) => [a, ...below(a.id, agents)]);

export function ModelPanel({ agent, agents }: { agent: Agent; agents: Agent[] }) {
  const { connectionId, model } = useAgentModel(agent);
  const { data: models } = useModels(connectionId);
  const team = below(agent.id, agents);
  const note = models?.find((m) => m.id === model)?.note;
  const apply = (choice: AgentModel) => void act(async () => {
    for (const a of team) await api.setModel(a.id, choice);
  });
  return (
    <div className="space-y-4">
      <ModelPicker agent={agent} />
      {agent.locked.includes('model') && <p className="flex items-start justify-between gap-3 text-soft"><span>{tr.modelLocked}</span><Lock agent={agent} field="model" label={tr.tabs.model} /></p>}
      {note && <p className="text-soft">{note}</p>}
      {team.length > 0 && connectionId && (
        <button type="button" className="btn" onClick={() => apply({ connectionId, model })}>{tr.applyDown(team.length)}</button>
      )}
      <p className="text-xs text-soft">{tr.modelNote}</p>
    </div>
  );
}

interface BranchProps { parent: string | null; agents: Agent[]; colors: Map<string, string>; open: string | null; setOpen: (id: string | null) => void }

function AgentRow({ agent, ...tree }: BranchProps & { agent: Agent }) {
  const { connectionId, model } = useAgentModel(agent);
  const { status } = useStore(useShallow((s) => agentState(s.view, agent.id)));
  const select = useStore((s) => s.select);
  const { data: connections } = useConnections();
  const { data: models } = useModels(connectionId);
  const expanded = tree.open === agent.id;
  const tool = connections?.find((c) => c.id === connectionId)?.label ?? '';
  const modelName = models?.find((m) => m.id === model)?.name ?? model.replace(/^claude-/, '');

  return (
    <li className="tree-item" data-active={status === 'working'} data-testid={`tree-${agent.name}`}>
      <div className={`rounded-lg border ${expanded ? 'border-line bg-raised' : 'border-transparent hover:bg-raised'}`}>
        <button type="button" aria-expanded={expanded} onClick={() => tree.setOpen(expanded ? null : agent.id)} className="flex w-full items-center gap-2.5 px-2 py-1.5 text-left">
          <span className="tree-icon" style={{ color: (agent.departmentId && tree.colors.get(agent.departmentId)) || 'var(--ink)' }}><Icon name={agent.icon} size={15} /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{agent.name}</span>
            <span className="block truncate text-xs text-soft">{tool}, <span className="text-ink">{modelName}</span></span>
          </span>
          {status !== 'idle' && <span className={statusColor[status]} title={tr.agentStatus[status]}><Icon name={status} size={14} /></span>}
          <span className={`text-soft transition-transform ${expanded ? 'rotate-90' : ''}`}><Icon name="chevron" size={12} /></span>
        </button>
        {expanded && (
          <div className="space-y-2 px-2 pb-2.5">
            <ModelPicker agent={agent} />
            <button type="button" onClick={() => select(agent.id)} className="text-xs text-soft underline hover:text-ink">{tr.details}</button>
          </div>
        )}
      </div>
      <Branch {...tree} parent={agent.id} />
    </li>
  );
}

function Branch(props: BranchProps) {
  const children = props.agents.filter((a) => a.managerId === props.parent);
  if (!children.length) return null;
  return <ul className={props.parent ? 'tree-branch' : ''}>{children.map((a) => <AgentRow key={a.id} agent={a} {...props} />)}</ul>;
}

/** Ekip ağacı: çizgiler kimin kime bağlı olduğunu, renkli çizgi o an çalışan ajanı gösterir. */
export function ModelOverview({ agents, departments }: { agents: Agent[]; departments: Department[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const colors = new Map(departments.map((d) => [d.id, d.color]));
  return (
    <div className="space-y-4">
      <p className="px-2 text-soft">{tr.modelsHint}</p>
      <Branch parent={null} agents={agents} colors={colors} open={open} setOpen={setOpen} />
      <p className="px-2 text-xs text-soft">{tr.modelNote}</p>
    </div>
  );
}

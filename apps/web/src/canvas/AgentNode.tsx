import { Handle, Position, useViewportStore, type Node, type NodeProps } from '@xyflow/react';
import { memo, useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { agentState, LEVEL_NAME, workedMs, type Agent, type PlanPreview, type TaskView } from '@orca/shared';
import { Icon, statusColor } from '../icons.tsx';
import { useAgentModel, useStore } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import type { Fold } from './collapse.ts';
import { CARD } from './layout.ts';

export type AgentNodeType = Node<{ agent: Agent; color: string | null; fold: Fold | null; drop: boolean }, 'agent'>;
export type ProposalNodeType = Node<{ proposal: PlanPreview['newAgents'][number] }, 'proposal'>;

/** Uzaktan bakınca kart yalnızca adı ve durum simgesini gösterir. */
const useFar = () => useViewportStore((s) => s.transform[2] < 0.55);

/** Görevde çalışılan süre. Ajan beklerken ve iş duraklatılmışken durur. */
export function Elapsed({ task }: { task: TaskView }) {
  const [now, setNow] = useState(() => Date.now());
  // Tekrar oynatmada süre son gösterilen olaya göredir.
  const shown = useStore((s) => (s.readOnly ? Date.parse(s.view.lastTs ?? '') : null));
  const running = !!task.workingSince && shown === null;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (!task.startedAt) return null;
  const s = Math.floor(workedMs(task, shown ?? now) / 1000);
  return <span className="shrink-0 tabular-nums">{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>;
}

/** Ekibe katılan kartlar yukarıdan aşağıya sırayla belirir. */
const enter = (y: number) => ({ animationDelay: `${Math.min(600, Math.round(y * 0.8))}ms` });

export const AgentNode = memo(function AgentNode({ data: { agent, color, fold, drop }, positionAbsoluteY }: NodeProps<AgentNodeType>) {
  const { status, task, text } = useStore(useShallow((s) => agentState(s.view, agent.id)));
  const selected = useStore((s) => s.selected === agent.id);
  const select = useStore((s) => s.select);
  const setCursor = useStore((s) => s.setCursor);
  const tabIndex = useStore((s) => (s.cursor === agent.id || (!s.cursor && agent.kind === 'orchestrator') ? 0 : -1));
  const own = useAgentModel(agent).model;
  const session = useStore((s) => s.view.sessionModels[agent.id]);
  const model = (status === 'working' && session) || own;
  const toggle = useStore((s) => s.toggleDepartment);
  const far = useFar();

  return (
    <div className="node-enter w-48" style={enter(positionAbsoluteY)}>
      <div className="relative">
      <Handle type="target" position={Position.Top} className="invisible" />
      <button
        type="button"
        tabIndex={tabIndex}
        onFocus={() => setCursor(agent.id)}
        onClick={() => select(agent.id)}
        aria-pressed={selected}
        data-agent={agent.id}
        className={`nopan pointer-events-auto block w-full overflow-hidden rounded-lg border bg-surface text-left transition-colors hover:border-soft ${
          drop ? 'border-accent ring-2 ring-accent' : selected ? 'border-ink' : status === 'approval' ? 'border-revise' : status === 'working' ? 'border-assign' : 'border-line'}`}
      >
        {far ? (
          <span className="flex items-center gap-2 px-2.5 text-lg leading-tight font-semibold" style={{ height: CARD - 2 }}>
            <span style={{ color: color ?? 'var(--soft)' }}><Icon name={agent.icon} size={24} /></span>
            <span className="line-clamp-2 min-w-0 flex-1">{agent.name}</span>
            <span className={statusColor[status]} title={tr.agentStatus[status]}><Icon name={status} size={22} /><span className="sr-only">{tr.agentStatus[status]}</span></span>
          </span>
        ) : (
        <>
        <span className="flex items-center gap-1.5 px-2.5 pt-2.5 text-[15px] leading-5 font-semibold">
          <span style={{ color: color ?? 'var(--soft)' }}><Icon name={agent.icon} /></span>
          <span className="truncate" title={agent.name}>{agent.name}</span>
          {agent.level && !agent.name.includes(LEVEL_NAME[agent.level]) && <span className="ml-auto shrink-0 text-xs font-normal text-soft">{LEVEL_NAME[agent.level]}</span>}
        </span>
        <span className="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-2.5 leading-5">
          <span className="flex min-w-0 items-center gap-1 text-soft" title={agent.locked.includes('model') ? tr.modelLocked : model}>
            <span className="truncate">{model.replace(/^claude-/, '')}</span>{agent.locked.includes('model') && <Icon name="lock" size={11} />}
          </span>
          <span className={`flex shrink-0 items-center gap-1 ${statusColor[status]}`}>
            <Icon name={status} size={14} />{tr.agentStatus[status]}
          </span>
        </span>
        </>
        )}
      </button>
      <Handle type="source" position={Position.Bottom} className="invisible" />
      </div>
      <div className={`relative flex justify-between gap-2 bg-ground px-1 py-1 text-soft ${far ? 'text-base' : ''}`} title={text}>
        {!far && <span className="truncate" data-testid="live-text">{text}</span>}
        {!far && task && <Elapsed task={task} />}
        {fold && (
          <button type="button" tabIndex={tabIndex} className="nodrag nopan pointer-events-auto ml-auto flex shrink-0 items-center gap-0.5 rounded px-1 hover:bg-raised hover:text-ink"
            aria-expanded={!fold.collapsed} aria-label={fold.collapsed ? tr.expand(fold.name, fold.hidden) : tr.collapse(fold.name)}
            title={fold.collapsed ? tr.expand(fold.name, fold.hidden) : tr.collapse(fold.name)} onClick={() => toggle(fold.id)}>
            {fold.collapsed && tr.hidden(fold.hidden)}
            <span className={fold.collapsed ? 'rotate-90' : '-rotate-90'}><Icon name="chevron" size={12} /></span>
          </button>
        )}
      </div>
    </div>
  );
});

/** Planın önerdiği, onaylanmadan ekibe girmeyen ajan. */
export function ProposalNode({ data: { proposal }, positionAbsoluteY }: NodeProps<ProposalNodeType>) {
  return (
    <div className="node-enter w-48" style={enter(positionAbsoluteY)} data-testid="proposal" title={proposal.reason}>
      <div className="relative opacity-60">
        <Handle type="target" position={Position.Top} className="invisible" />
        <div className="rounded-lg border border-dashed border-accent bg-surface">
          <p className="flex items-center gap-2 px-2.5 pt-2.5 text-[15px] leading-5 font-semibold"><Icon name={proposal.icon} /><span className="truncate">{proposal.name}</span></p>
          <p className="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-2.5 leading-5">
            <span className="truncate text-soft">{proposal.model.replace(/^claude-/, '')}</span><span className="text-accent">{tr.proposed}</span>
          </p>
        </div>
        <Handle type="source" position={Position.Bottom} className="invisible" />
      </div>
      <p className="truncate px-1 py-1 opacity-60">{proposal.reason}</p>
    </div>
  );
}

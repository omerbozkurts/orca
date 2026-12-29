import { Background, Controls, Panel, ReactFlow, type Edge, type OnNodeDrag, type ReactFlowInstance } from '@xyflow/react';
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { PlanPreview, Workspace } from '@orca/shared';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { act, useStore, useStoreApi } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import { AgentNode, ProposalNode, type AgentNodeType, type ProposalNodeType } from './AgentNode.tsx';
import { BeamEdge } from './BeamEdge.tsx';
import { foldTeam } from './collapse.ts';
import { layoutTree, NODE } from './layout.ts';
import { neighbour } from './neighbour.ts';

const nodeTypes = { agent: AgentNode, proposal: ProposalNode };
const edgeTypes = { beam: BeamEdge };
type CanvasNode = AgentNodeType | ProposalNodeType;
const FIT = { padding: '16px', maxZoom: 1.1 } as const;

function Toolbar() {
  const setDialog = useStore((s) => s.setDialog);
  const item = 'h-7 rounded px-2 text-soft hover:bg-raised hover:text-ink';
  return (
    <Panel position="top-left" className="flex rounded-md border border-line bg-surface p-px text-xs">
      <button type="button" className={`${item} flex items-center gap-1`} onClick={() => setDialog({ kind: 'agent' })}><Icon name="plus" size={13} />{tr.addAgent}</button>
      {(['departments', 'roles', 'templates'] as const).map((kind) => (
        <button key={kind} type="button" className={item} onClick={() => setDialog({ kind })}>{tr[kind]}</button>
      ))}
    </Panel>
  );
}

/** Üstü ekranda olan öneriler. Önerilen yöneticinin altındaki öneriler de zincirle gelir. */
function shownProposals(all: PlanPreview['newAgents'], ids: string[]) {
  const shown = new Set(ids);
  const list: typeof all = [];
  for (let rest = all; ;) {
    const next = rest.filter((p) => shown.has(p.managerId));
    if (!next.length) return list;
    for (const p of next) shown.add(p.id);
    list.push(...next);
    rest = rest.filter((p) => !next.includes(p));
  }
}

export const OrgCanvas = memo(function OrgCanvas({ workspace }: { workspace: Workspace }) {
  const store = useStoreApi();
  const { readOnly } = store.getState();
  const { agents, departments } = workspace;
  // Panel boyutu değişince şema yeniden sığdırılır.
  const [flow, setFlow] = useState<ReactFlowInstance<CanvasNode, Edge> | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const collapsed = useStore((s) => s.collapsed);
  const plan = useStore((s) => s.view.approvals.find((a) => a.plan)?.plan);
  const [drag, setDrag] = useState<{ id: string; position: { x: number; y: number }; over: string | null } | null>(null);

  const { visible, hidden, folds } = useMemo(() => foldTeam(agents, departments, collapsed), [agents, departments, collapsed]);
  // Onay bekleyen planın önerdiği ajanlar, yöneticileri görünüyorsa yarı saydam çizilir.
  const proposals = useMemo(() => shownProposals(plan?.newAgents ?? [], visible.map((a) => a.id)), [plan, visible]);
  const tree = useMemo(() => [...visible, ...proposals].map(({ id, managerId }) => ({ id, managerId })), [visible, proposals]);
  const positions = useMemo(() => layoutTree(tree), [tree]);

  const still = useMemo<CanvasNode[]>(() => {
    const place = (id: string) => ({ id, position: { x: positions[id]!.x, y: positions[id]!.y }, ...NODE });
    return [
      ...visible.filter((a) => positions[a.id]).map((agent): AgentNodeType => ({
        ...place(agent.id), type: 'agent', draggable: !readOnly && agent.kind !== 'orchestrator',
        data: {
          agent, color: departments.find((d) => d.id === agent.departmentId)?.color ?? null, fold: folds.get(agent.id) ?? null,
          drop: false,
        },
      })),
      ...proposals.filter((p) => positions[p.id]).map((proposal): ProposalNodeType => ({ ...place(proposal.id), type: 'proposal', draggable: false, data: { proposal } })),
    ];
  }, [visible, proposals, departments, folds, positions, readOnly]);
  // Sürüklerken yalnızca taşınan ve hedef kart yenilenir.
  const nodes = useMemo(() => (!drag ? still : still.map((n) => (n.id === drag.id ? { ...n, position: drag.position, zIndex: 10 }
    : n.id === drag.over && n.type === 'agent' ? { ...n, data: { ...n.data, drop: true } } : n))), [still, drag]);
  const edges = useMemo<Edge[]>(() => {
    const byId = new Map(agents.map((a) => [a.id, a]));
    return tree.flatMap(({ id, managerId }) => (managerId && positions[id] && positions[managerId]
      ? [{ id, source: managerId, target: id, type: 'beam', data: { hang: !!positions[id].hang, name: byId.get(id)?.name ?? null, insert: !readOnly && byId.get(managerId)?.kind !== 'specialist' } }] : []));
  }, [tree, agents, positions, readOnly]);

  useEffect(() => {
    if (!flow || !box.current) return;
    const observer = new ResizeObserver(() => void flow.fitView(FIT));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [flow]);
  useEffect(() => {
    if (!flow) return;
    const frame = requestAnimationFrame(() => void flow.fitView(FIT));
    return () => cancelAnimationFrame(frame);
  }, [flow, positions]);
  // Gizlenen çizgide oynayacak hüzme beklemez, yolun görünen kısmına geçer.
  useEffect(() => {
    const skip = () => {
      const { beams, endBeam } = store.getState();
      for (const id of hidden) if (beams[id]?.[0]) return endBeam(id, beams[id][0].id);
    };
    skip();
    return store.subscribe(skip);
  }, [hidden, store]);
  // Üzerinde durulan ajan şemadan kalkarsa sekme tuşu yeniden orkestratöre uğrar.
  useEffect(() => {
    const { cursor, setCursor } = store.getState();
    if (cursor && !visible.some((a) => a.id === cursor)) setCursor(null);
  }, [visible, store]);

  const onKeyDown = (e: KeyboardEvent) => {
    const id = e.target instanceof HTMLElement ? e.target.dataset.agent : undefined;
    if (!id || e.ctrlKey || e.altKey || e.metaKey) return;
    const next = neighbour(e.key, id, visible, positions);
    if (!next) return;
    e.preventDefault();
    const card = box.current!.querySelector<HTMLElement>(`[data-agent="${CSS.escape(next)}"]`)!;
    card.focus({ preventScroll: true });
    const [a, b] = [card.getBoundingClientRect(), box.current!.getBoundingClientRect()];
    const { x, y } = positions[next]!;
    if (a.left < b.left || a.right > b.right || a.top < b.top || a.bottom > b.bottom) void flow?.setCenter(x + NODE.width / 2, y + NODE.height / 2, { zoom: flow.getZoom() });
  };

  /** Fare bir ajanın üzerindeyse o ajan. Kartın kendisi ve şu anki yöneticisi hedef sayılmaz. */
  const targetOf = (e: MouseEvent | TouchEvent, id: string) => {
    const at = flow!.screenToFlowPosition('clientX' in e ? { x: e.clientX, y: e.clientY } : { x: e.changedTouches[0]!.clientX, y: e.changedTouches[0]!.clientY });
    const hit = visible.find((a) => {
      const p = positions[a.id];
      return a.id !== id && p && at.x >= p.x && at.x <= p.x + NODE.width && at.y >= p.y && at.y <= p.y + NODE.height;
    });
    return hit && hit.id !== agents.find((a) => a.id === id)!.managerId ? hit : null;
  };
  const onNodeDrag: OnNodeDrag<CanvasNode> = (e, node) => setDrag({ id: node.id, position: node.position, over: targetOf(e, node.id)?.id ?? null });
  const onNodeDragStop: OnNodeDrag<CanvasNode> = (e, node) => {
    const target = targetOf(e, node.id);
    setDrag(null);
    if (target) void act(() => api.updateAgent(node.id, { managerId: target.id }));
  };

  return (
    <div ref={box} className="size-full" onKeyDown={onKeyDown}>
    <p id="canvas-keys" className="sr-only">{tr.canvasKeys}</p>
    <ReactFlow
      onInit={setFlow}
      aria-label={tr.canvas} aria-describedby="canvas-keys"
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      fitView fitViewOptions={FIT} minZoom={0.2} maxZoom={1.6}
      nodesConnectable={false} nodesFocusable={false} edgesFocusable={false} elementsSelectable={false}
      nodeDragThreshold={6} onNodeDrag={onNodeDrag} onNodeDragStop={onNodeDragStop}
      onNodeDragStart={() => { store.getState().hideCard(true); }}
      onPaneClick={() => { store.getState().hideCard(true); }}
      onMoveStart={() => { store.getState().hideCard(true); }}
    >
      <Background bgColor="var(--ground)" color="transparent" />
      <Controls showInteractive={false} orientation="horizontal" />
      {!readOnly && <Toolbar />}
      {!readOnly && agents.length === 1 && !proposals.length && <Panel position="bottom-center" className="max-w-sm text-center text-soft">{tr.emptyTeam}</Panel>}
      {drag && <Panel position="bottom-center" className="rounded-md border border-line bg-surface px-3 py-1 text-xs">{tr.dropHint}</Panel>}
    </ReactFlow>
    </div>
  );
});

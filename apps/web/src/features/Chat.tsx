import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isRunOver, tierModels, type Agent, type ApprovalDecision, type ApprovalView, type GitPlace, type PlanPreview, type Project, type Tier } from '@orca/shared';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { act, useStore } from '../store/workspace.ts';
import { tokens, tr } from '../tr.ts';
import { ChecksButton } from './Checks.tsx';
import { useConnections } from './Models.tsx';

type Tiers = Record<string, Tier>;
const short = (model: string) => model.replace(/^claude-/, '');

/** Plandaki görevler. Uzmanın model seviyesi yalnızca bu iş için değiştirilebilir. */
function PlanList({ plan, tiers, setTiers, agents }: { agents: Agent[]; plan: PlanPreview; tiers: Tiers; setTiers: (tiers: Tiers) => void }) {
  const { data: connections = [] } = useConnections();
  const modelOf = (t: PlanPreview['tasks'][number]) => {
    // Bağlantısı seçilmemiş yeni ajan, ekipteki ilk üstünün bağlantısını kullanır.
    let owner = t.agentId;
    let chosen: string | undefined;
    for (let n; !chosen && (n = plan.newAgents.find((a) => a.id === owner)); owner = n.managerId) chosen = n.connectionId;
    const connection = connections.find((c) => c.id === (chosen ?? agents.find((a) => a.id === owner)?.connectionId));
    return (connection && tierModels(connection)[tiers[t.id]!]) ?? t.model;
  };
  return (
    <ol className="mt-1.5 space-y-2.5">
      {plan.tasks.map((t, i) => (
        <li key={t.id}>
          <p className="break-words">{i + 1}. {t.sprint && `${tr.sprint(t.sprint)}, `}{t.agentName}: {t.title}{t.after.length > 0 && ` ${tr.after(t.after.join(', '))}`}</p>
          <p className="mt-0.5 flex items-center gap-2 text-xs text-soft">
            {t.tier && (
              <select className="field shrink-0" aria-label={tr.taskTier(t.title)} value={tiers[t.id] ?? t.tier} onChange={(e) => setTiers({ ...tiers, [t.id]: e.target.value as Tier })}>
                {(Object.keys(tr.tier) as Tier[]).map((x) => <option key={x} value={x}>{tr.tier[x]}</option>)}
              </select>
            )}
            <span className="min-w-0">{tiers[t.id] ? `${short(modelOf(t))}, ${tr.yourChoice}` : `${short(t.model)}, ${t.modelReason}`}</span>
          </p>
        </li>
      ))}
      {plan.stage === 'discovery' && <li className="text-soft">{tr.discoveryNote}</li>}
      {plan.newAgents.map((n) => <li key={n.id} className="rounded-md bg-raised px-2 py-1">{tr.willJoin(n.name, n.managerName, `${n.connection ? `${n.connection}, ` : ''}${short(n.model)}`)} <span className="text-soft">{n.reason}</span></li>)}
    </ol>
  );
}

function Approval({ approval, project, agents }: { project: Project; approval: ApprovalView; agents: Agent[] }) {
  const { id: projectId, sample } = project;
  const setTab = useStore((s) => s.setTab);
  const { kind, title, detail, plan } = approval;
  const [busy, setBusy] = useState(false);
  const [tiers, setTiers] = useState<Tiers>({});
  const [autoTeam, setAutoTeam] = useState(false);
  const answer = async (decision: ApprovalDecision) => {
    setBusy(true);
    await act(async () => {
      if (autoTeam && decision === 'approved') await api.updateProject(projectId, { autoTeam: true });
      await api.approve(approval.approvalId, decision, plan && decision === 'approved' ? tiers : undefined);
    });
    setBusy(false);
  };
  const agent = agents.find((a) => a.id === approval.agentId);
  return (
    <section aria-label={title} className="px-4 pt-3 not-first:border-t not-first:border-line" data-testid="approval">
      {kind === 'permission' && agent && <p className="mb-1.5 flex items-start gap-1.5"><span className="pt-0.5 text-revise"><Icon name="approval" /></span>{(/^https?:\/\//.test(title) ? tr.webFrom : tr.permissionFrom)(agent.name)}</p>}
      <p className={kind === 'permission' ? 'rounded-md bg-raised px-2.5 py-1.5 font-mono break-words whitespace-pre-wrap' : 'font-semibold'}>{title}</p>
      {plan ? <><PlanList plan={plan} tiers={tiers} setTiers={setTiers} agents={agents} />{plan.estimate && <p className="mt-2 text-xs text-soft">{tr.estimate(tokens(plan.estimate.low), tokens(plan.estimate.high), plan.estimate.runs)}</p>}</> : <p className={`mt-1 break-words whitespace-pre-line ${kind === 'checks' ? 'rounded bg-ground px-2 py-1 font-mono' : 'text-soft'}`}>{detail}</p>}
      {!!plan?.newAgents.length && <label className="mt-2.5 flex items-center gap-2 text-xs text-soft"><input type="checkbox" checked={autoTeam} onChange={(e) => setAutoTeam(e.target.checked)} />{tr.autoTeamFuture}</label>}
      {kind === 'checks' && <p className="mt-1.5 text-xs text-soft">{tr.checksRisk}</p>}
      <div className="bottom-0 mt-1 flex flex-wrap gap-2 bg-surface py-3 md:sticky">
        <button type="button" className="btn-main" disabled={busy} onClick={() => void answer('approved')}>{tr.approve[kind]}</button>
        {kind === 'permission' && !sample && <button type="button" className="btn" disabled={busy} onClick={() => void answer('approved_run')}>{tr.approveRun}</button>}
        {kind === 'checks' && <ChecksButton projectId={projectId} label={tr.editChecks} />}
        {(kind === 'final' || kind === 'escalation') && !sample && <button type="button" className="btn" onClick={() => setTab('changes')}>{tr.showChanges}</button>}
        {tr.reject[kind] && (
          <button type="button" className="btn" disabled={busy} onClick={() => void answer('rejected')}>{tr.reject[kind]}</button>
        )}
      </div>
    </section>
  );
}

/** Gerçek projede işe başlamadan önce sorulanlar: kim yapacak, git hazır mı. */
function useSetup(projectId: string, agents: Agent[], sample: boolean) {
  const client = useQueryClient();
  const models = useStore((s) => s.view.models);
  const { data: connections = [] } = useConnections();
  const { data: git } = useQuery({ queryKey: ['git', projectId], queryFn: () => api.git(projectId), enabled: !sample });
  const [chosen, setChosen] = useState<string | null>(null);
  const [allowDirty, setAllowDirty] = useState(false);
  const canWork = (a: Agent) => {
    const id = models[a.id]?.connectionId ?? a.connectionId;
    return connections.some((c) => c.id === id);
  };
  const workers = agents.filter((a) => a.kind === 'specialist');
  // Seçim yoksa iş ekibe gider, orkestratör dağıtır.
  const worker = workers.find((a) => a.id === chosen) ?? agents.find((a) => a.kind === 'orchestrator');
  const needsGit = !!git && !git.branch;
  const ready = sample || (!!git && !needsGit && !!worker && canWork(worker) && (!git.dirty || allowDirty));
  const setupGit = (place: GitPlace) => void act(async () => {
    await api.setupGit(projectId, place);
    await client.invalidateQueries({ queryKey: ['git', projectId] });
  });
  const bar = !sample && (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 pt-2 text-xs">
      <label className="flex items-center gap-2 text-soft">{tr.worker}
        <select className="field" value={chosen ?? ''} onChange={(e) => setChosen(e.target.value || null)}>
          <option value="">{tr.wholeTeam}</option>
          {workers.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      <ChecksButton projectId={projectId} label={tr.checks} className="text-soft underline hover:text-ink" />
      {worker && connections.length > 0 && !canWork(worker) && <span className="text-revise">{tr.workerCannot}</span>}
      {needsGit && (
        <span className="flex flex-wrap items-center gap-2 text-revise">{git.repo ? tr.noCommit : tr.noGit}
          <button type="button" className="btn" title={tr.skipGitHint} onClick={() => setupGit('orca')}>{tr.skipGit}</button>
          <button type="button" className="btn" onClick={() => setupGit('project')}>{tr.initGit}</button>
        </span>
      )}
      {git?.hidden && (
        <span className="flex flex-wrap items-center gap-2 text-soft" title={tr.skipGitHint}>{tr.gitSkipped}
          <button type="button" className="underline hover:text-ink" onClick={() => setupGit('project')}>{tr.useGit}</button>
        </span>
      )}
      {!!git?.branch && git.dirty > 0 && (
        <label className="flex items-center gap-2 text-revise">
          <input type="checkbox" checked={allowDirty} onChange={(e) => setAllowDirty(e.target.checked)} />{tr.dirty(git.dirty)}
        </label>
      )}
    </div>
  );
  return { bar, ready, options: sample ? {} : { ...(chosen && { agentId: chosen }), allowDirty } };
}

export function Chat({ project, agents }: { project: Project; agents: Agent[] }) {
  const { id: projectId, sample } = project;
  const { run, messages, approvals } = useStore((s) => s.view);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages.length, approvals.length]);

  const idle = !run || isRunOver(run.status);
  const setup = useSetup(projectId, agents, sample);
  const gate = approvals.find((a) => a.kind !== 'permission')?.kind;
  const answering = gate === 'clarification';
  // Son onay beklerken yazılan mesaj ajana düzeltme olarak gider.
  const revising = !sample && !!gate && !answering && gate !== 'checks' && run?.status !== 'paused';
  const enabled = idle ? setup.ready : answering || revising;
  const placeholder = idle ? (sample ? tr.requestPlaceholder : setup.ready ? tr.realPlaceholder : tr.setupPlaceholder) : revising ? (gate === 'plan' ? tr.planPlaceholder : tr.revisePlaceholder) : answering ? tr.answerPlaceholder
    : run.status === 'paused' ? tr.pausedPlaceholder : approvals.length ? tr.approvalPlaceholder : tr.busyPlaceholder;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const content = text.trim();
    if (!content || !enabled) return;
    void act(async () => {
      await (idle ? api.createRun(projectId, content, setup.options) : api.message(run.id, content));
      setText('');
    });
  };

  return (
    <section aria-label={tr.chat} className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex min-h-0 flex-1 max-md:flex-col-reverse">
      <div className="min-w-0 flex-1 space-y-3 overflow-y-auto px-4 py-3" role="log" aria-label={tr.messages} tabIndex={0}>
        {messages.length === 0 && (
          <div className="space-y-2 text-soft">
            <p className="text-base text-ink">{sample ? tr.chatEmpty : tr.chatEmptyRealTitle}</p>
            <p>{sample ? tr.chatEmptyNote : tr.chatEmptyReal}</p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className="grid max-w-3xl grid-cols-[88px_1fr] gap-3">
            <p className="text-soft">{m.author === 'user' ? tr.you : agents.find((a) => a.id === m.agentId)?.name ?? (sample ? tr.orchestrator : 'Orca')}</p>
            <p className={`whitespace-pre-wrap ${m.author === 'user' ? 'font-semibold' : ''}`}>{m.content}</p>
          </div>
        ))}
        <div ref={end} />
      </div>
      {approvals.length > 0 && (
        <div className="shrink-0 overflow-y-auto border-line max-md:max-h-[85%] max-md:border-b md:w-96 md:border-l">{approvals.map((a) => <Approval key={a.approvalId} project={project} approval={a} agents={agents} />)}</div>
      )}
      </div>
      {idle && setup.bar}
      <form onSubmit={submit} className={`flex gap-2 px-4 py-2.5 ${idle && setup.bar ? '' : 'border-t border-line'}`}>
        <input
          value={text} onChange={(e) => setText(e.target.value)} disabled={!enabled} placeholder={placeholder}
          aria-label={answering ? tr.answerPlaceholder : tr.chat} maxLength={4000}
          className="field flex-1 px-3"
        />
        <button className="btn-main" disabled={!enabled || !text.trim()}>{tr.send}</button>
      </form>
    </section>
  );
}

import { useState, type FormEvent, type ReactNode } from 'react';
import type { Agent, LockedField, Project, UpdateAgentBody, Workspace } from '@orca/shared';
import { api } from '../api.ts';
import { act, useStore } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import { Lock } from './Lock.tsx';
import { below } from './Models.tsx';
import { DepartmentOptions, Field, LevelSelect, managersFor, PermissionSelect } from './OrgDialogs.tsx';

function Row({ agent, field, label, children }: { agent: Agent; field: LockedField; label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between"><span className="font-semibold">{label}</span><Lock agent={agent} field={field} label={label} /></div>
      <label className="block"><span className="sr-only">{label}</span>{children}</label>
    </div>
  );
}

/** API anahtarıyla çalışan bağlantıların iş başına harcama sınırı. */
function Budget({ project }: { project: Project }) {
  const spent = useStore((s) => Object.values(s.view.usage).reduce((n, u) => n + u.cost, 0));
  const [value, setValue] = useState(project.budgetUsd?.toString() ?? '');
  const save = (e: FormEvent) => {
    e.preventDefault();
    void act(() => api.updateProject(project.id, { budgetUsd: value ? Number(value) : null }));
  };
  return (
    <form onSubmit={save} className="space-y-1">
      <label className="grid gap-1">{tr.budget}
        <span className="flex gap-1.5">
          <input className="field flex-1" type="number" min="0.01" max="10000" step="0.01" placeholder={tr.noBudget} value={value} onChange={(e) => setValue(e.target.value)} />
          <button className="btn" disabled={value === (project.budgetUsd?.toString() ?? '')}>{tr.save}</button>
        </span>
      </label>
      <p className="text-xs text-soft">{tr.budgetHint}{spent > 0 && ` ${tr.spent(spent)}`}</p>
    </form>
  );
}

export function AgentSettings({ agent, workspace }: { agent: Agent; workspace: Workspace }) {
  const { agents, departments, project } = workspace;
  const select = useStore((s) => s.select);
  const [draft, setDraft] = useState<UpdateAgentBody>({});
  const [removing, setRemoving] = useState(false);
  const value = { ...agent, ...draft };
  const set = (patch: UpdateAgentBody) => setDraft({ ...draft, ...patch });
  const boss = agents.find((a) => a.id === agent.managerId);
  const team = below(agent.id, agents);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act(async () => {
      await api.updateAgent(agent.id, draft);
      setDraft({});
    });
  };
  return (
    <div className="space-y-5">
      <form onSubmit={submit} className="space-y-4">
        <Row agent={agent} field="name" label={tr.name}><input className="field w-full" required maxLength={60} value={value.name} onChange={(e) => set({ name: e.target.value })} /></Row>
        {boss && (
          <Row agent={agent} field="managerId" label={tr.manager}>
            <select className="field w-full" value={value.managerId ?? ''} onChange={(e) => set({ managerId: e.target.value })}>
              {managersFor(agent, agents, team).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Row>
        )}
        {boss && (
          <Row agent={agent} field="departmentId" label={tr.department}>
            <select className="field w-full" value={value.departmentId ?? ''} onChange={(e) => set({ departmentId: e.target.value || null })}>
              <option value="">{tr.noDepartment}</option><DepartmentOptions departments={departments} />
            </select>
          </Row>
        )}
        {agent.kind === 'specialist' && <Field label={tr.level} note={tr.levelHint}><LevelSelect value={value.level} boss={agents.find((a) => a.id === value.managerId)} onChange={(level) => set({ level })} /></Field>}
        {agent.kind === 'specialist' && <Row agent={agent} field="permission" label={tr.permission}><PermissionSelect value={value.permission} onChange={(permission) => set({ permission })} /></Row>}
        <Row agent={agent} field="instructions" label={tr.instructions}>
          <textarea className="field h-32 w-full resize-y" maxLength={4000} placeholder={tr.instructionsHint} value={value.instructions} onChange={(e) => set({ instructions: e.target.value })} />
        </Row>
        <button className="btn-main" disabled={!Object.keys(draft).length}>{tr.save}</button>
      </form>
      {agent.kind === 'orchestrator' && !project.sample && (
        <label className="flex items-start gap-2 border-t border-line pt-4">
          <input type="checkbox" className="mt-1" checked={project.autoTeam} onChange={(e) => void act(() => api.updateProject(project.id, { autoTeam: e.target.checked }))} />
          <span>{tr.autoTeam}<span className="block text-xs text-soft">{tr.autoTeamHint}</span></span>
        </label>
      )}
      {agent.kind === 'orchestrator' && !project.sample && <Budget key={project.budgetUsd} project={project} />}
      {boss && (
        <div className="border-t border-line pt-4">
          {removing ? (
            <div className="space-y-2">
              <p>{tr.removeAgentConfirm(agent.name, team.length ? boss.name : null)}</p>
              <div className="flex gap-2">
                <button type="button" className="btn text-danger" onClick={() => void act(async () => { await api.removeAgent(agent.id); select(null); })}>{tr.yesRemove}</button>
                <button type="button" className="btn" onClick={() => setRemoving(false)}>{tr.cancelEdit}</button>
              </div>
            </div>
          ) : <button type="button" className="text-danger hover:underline" onClick={() => setRemoving(true)}>{tr.removeAgent}</button>}
        </div>
      )}
    </div>
  );
}

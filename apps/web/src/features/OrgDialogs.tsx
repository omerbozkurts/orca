import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { canLead, isBelow, Level, LEVEL_NAME, levelUnder, RoleIcon, type Agent, type CreateRoleBody, type Department, type Permission, type Role, type RoleArea, type Tier, type Workspace } from '@orca/shared';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { useStore } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import { Dialog } from './Dialog.tsx';

export const useRoles = () => useQuery({ queryKey: ['roles'], queryFn: api.roles });
const small = 'px-1.5 text-soft hover:text-ink';

/** Hata pencerenin içinde gösterilir, sayfadaki uyarı pencerenin arkasında kalır. */
function useSubmit() {
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>, done?: () => void) => {
    setBusy(true);
    try {
      await work();
      setFailure(null);
      done?.();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
  };
  return { run, busy, error: failure && <p role="alert" className="text-danger">{failure}</p> };
}

export function Field({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) {
  return <label className="block space-y-1"><span className="font-semibold">{label}</span>{children}{note && <span className="block text-xs text-soft">{note}</span>}</label>;
}

export function DepartmentOptions({ departments }: { departments: Department[] }) {
  return <>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</>;
}

function RoleOptions({ roles, managersOnly }: { roles: Role[]; managersOnly: boolean }) {
  const groups = [
    [tr.customRoles, roles.filter((r) => !r.builtin && (!managersOnly || r.kind === 'manager'))],
    ...(Object.keys(tr.roleAreas) as RoleArea[]).map((area) => [tr.roleAreas[area], roles.filter((r) => r.area === area && (!managersOnly || r.kind === 'manager'))] as const),
  ] as const;
  return <>{groups.map(([label, list]) => list.length > 0 && <optgroup key={label} label={label}>{list.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</optgroup>)}</>;
}

function AgentForm({ workspace, managerId, above, close }: { workspace: Workspace; managerId?: string | undefined; above?: string | undefined; close: () => void }) {
  const { agents, departments, project } = workspace;
  const setDialog = useStore((s) => s.setDialog);
  const { data: roles = [] } = useRoles();
  const [roleId, setRoleId] = useState('');
  const [name, setName] = useState('');
  const [level, setLevel] = useState<Level | null>(null);
  const role = roles.find((r) => r.id === roleId);
  // Senior ve mid altına yalnızca uzman bağlanır.
  const managers = agents.filter((a) => (role?.kind === 'manager' ? a.kind !== 'specialist' : canLead(a)));
  const [picked, setManager] = useState(managerId ?? agents.find((a) => a.kind === 'orchestrator')!.id);
  const manager = managers.some((a) => a.id === picked) ? picked : managers[0]!.id;
  const boss = agents.find((a) => a.id === manager)!;
  const chosen = level && (!boss.level || isBelow(level, boss.level)) ? level : levelUnder(boss);
  const [department, setDepartment] = useState('auto');
  const { run, busy, error } = useSubmit();
  const nameOf = (id: string) => agents.find((a) => a.id === id)?.name ?? '';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => api.addAgent({
      projectId: project.id, roleId, managerId: manager, ...(role?.kind === 'specialist' && { level: chosen }), ...(name.trim() && { name: name.trim() }), ...(above && { above }),
      ...(department !== 'auto' && { departmentId: department || null }),
    }), close);
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {above && <p className="text-soft">{tr.insertHint(nameOf(manager), nameOf(above))}</p>}
      <Field label={tr.role}>
        <select className="field w-full" required value={roleId} onChange={(e) => setRoleId(e.target.value)}>
          <option value="" disabled />
          <RoleOptions roles={roles} managersOnly={!!above} />
        </select>
      </Field>
      <button type="button" className="-mt-2 block text-xs text-soft underline hover:text-ink" onClick={() => setDialog({ kind: 'roles' })}>{tr.newRole}</button>
      <Field label={tr.name}><input className="field w-full" maxLength={60} placeholder={role?.name ?? tr.nameHint} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      {role?.kind === 'specialist' && <Field label={tr.level} note={tr.levelHint}><LevelSelect value={chosen} boss={boss} onChange={setLevel} /></Field>}
      <div className="grid grid-cols-2 gap-3">
        {!above && (
          <Field label={tr.manager}>
            <select className="field w-full" value={manager} onChange={(e) => setManager(e.target.value)}>{managers.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          </Field>
        )}
        <Field label={tr.department}>
          <select className="field w-full" value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="auto">{tr.managersDepartment}</option><DepartmentOptions departments={departments} /><option value="">{tr.noDepartment}</option>
          </select>
        </Field>
      </div>
      {error}
      <div className="flex justify-end"><button className="btn-main" disabled={busy || !roleId}>{tr.add}</button></div>
    </form>
  );
}

/** Kıdemli birinin altında yalnızca ondan düşük kıdemler seçilir. */
export function LevelSelect({ value, boss, onChange }: { value: Level | null; boss: Agent | undefined; onChange: (value: Level | null) => void }) {
  return (
    <select className="field w-full" value={value ?? ''} onChange={(e) => onChange((e.target.value || null) as Level | null)}>
      {(!boss?.level || !value) && <option value="">{tr.noLevel}</option>}
      {Level.options.filter((l) => !boss?.level || l === value || isBelow(l, boss.level)).map((l) => <option key={l} value={l}>{LEVEL_NAME[l]}</option>)}
    </select>
  );
}

function DepartmentRow({ department, all }: { department: Department; all: Department[] }) {
  const [name, setName] = useState(department.name);
  const { run, busy, error } = useSubmit();
  const save = (patch: Parameters<typeof api.updateDepartment>[1]) => void run(() => api.updateDepartment(department.id, patch));
  const rename = () => { if (name.trim() && name.trim() !== department.name) save({ name: name.trim() }); else setName(department.name); };
  return (
    <li className="space-y-1">
      <div className="flex items-center gap-2">
        <input type="color" className="size-8 shrink-0 cursor-pointer rounded border border-line bg-ground p-0.5" aria-label={`${department.name}: ${tr.color}`} defaultValue={department.color} onBlur={(e) => { if (e.target.value !== department.color) save({ color: e.target.value }); }} />
        <input className="field flex-1" maxLength={60} aria-label={`${department.name}: ${tr.name}`} value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <select className="field w-44" aria-label={`${department.name}: ${tr.parentDepartment}`} value={department.parentId ?? ''} disabled={busy} onChange={(e) => save({ parentId: e.target.value || null })}>
          <option value="">{tr.topLevel}</option><DepartmentOptions departments={all.filter((d) => d.id !== department.id)} />
        </select>
        <button type="button" className={small} disabled={busy} aria-label={tr.removeDepartment(department.name)} onClick={() => void run(() => api.removeDepartment(department.id))}><Icon name="close" size={14} /></button>
      </div>
      {error}
    </li>
  );
}

function Departments({ workspace }: { workspace: Workspace }) {
  const { departments, project } = workspace;
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const { run, busy, error } = useSubmit();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => api.addDepartment({ projectId: project.id, name: name.trim(), parentId: parentId || null }), () => setName(''));
  };
  return (
    <div className="space-y-4">
      <p className="text-soft">{departments.length ? tr.departmentsHint : tr.noDepartments}</p>
      <ul className="space-y-2">{departments.map((d) => <DepartmentRow key={`${d.id} ${d.name} ${d.color}`} department={d} all={departments} />)}</ul>
      <form onSubmit={submit} className="flex gap-2 border-t border-line pt-4">
        <input className="field flex-1" required maxLength={60} aria-label={tr.departmentName} placeholder={tr.departmentName} value={name} onChange={(e) => setName(e.target.value)} />
        <select className="field w-44" aria-label={tr.parentDepartment} value={parentId} onChange={(e) => setParentId(e.target.value)}><option value="">{tr.topLevel}</option><DepartmentOptions departments={departments} /></select>
        <button className="btn-main" disabled={busy || !name.trim()}>{tr.addDepartment}</button>
      </form>
      {error}
    </div>
  );
}

const EMPTY: CreateRoleBody = { name: '', icon: 'pen', kind: 'specialist', tier: 'balanced', instructions: '', permission: 'developer' };
const bodyOf = ({ name, icon, kind, tier, instructions, permission }: Role): CreateRoleBody =>
  ({ name, icon: RoleIcon.catch('layers').parse(icon), kind: kind === 'manager' ? 'manager' : 'specialist', tier, instructions, permission });

function RoleForm({ role, roles, onDone }: { role: Role | null; roles: Role[]; onDone: () => void }) {
  const client = useQueryClient();
  const [value, setValue] = useState<CreateRoleBody>(role ? bodyOf(role) : EMPTY);
  const { run, busy, error } = useSubmit();
  const set = (patch: Partial<CreateRoleBody>) => setValue({ ...value, ...patch });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await (role ? api.updateRole(role.id, value) : api.addRole(value));
      await client.invalidateQueries({ queryKey: ['roles'] });
    }, onDone);
  };
  return (
    <form onSubmit={submit} className="space-y-4" aria-label={role ? tr.editRole(role.name) : tr.newRole}>
      {role ? <p className="text-soft">{tr.roleEditNote}</p> : (
        <Field label={tr.startFrom}>
          <select className="field w-full" defaultValue="" onChange={(e) => { const from = roles.find((r) => r.id === e.target.value); setValue(from ? { ...bodyOf(from), name: value.name } : { ...EMPTY, name: value.name }); }}>
            <option value="">{tr.blank}</option><RoleOptions roles={roles} managersOnly={false} />
          </select>
        </Field>
      )}
      <Field label={tr.name}><input className="field w-full" required maxLength={60} value={value.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Field label={tr.instructions}><textarea className="field h-28 w-full resize-y" maxLength={4000} placeholder={tr.roleInstructionsHint} value={value.instructions} onChange={(e) => set({ instructions: e.target.value })} /></Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label={tr.kind}><select className="field w-full" value={value.kind} onChange={(e) => set({ kind: e.target.value as CreateRoleBody['kind'] })}>{(['specialist', 'manager'] as const).map((k) => <option key={k} value={k}>{tr.kinds[k]}</option>)}</select></Field>
        <Field label={tr.tierLabel}><select className="field w-full" value={value.tier} onChange={(e) => set({ tier: e.target.value as Tier })}>{(Object.keys(tr.tier) as Tier[]).map((t) => <option key={t} value={t}>{tr.tier[t]}</option>)}</select></Field>
        {value.kind === 'specialist' && <Field label={tr.permission}><PermissionSelect value={value.permission} onChange={(permission) => set({ permission })} /></Field>}
      </div>
      <fieldset>
        <legend className="mb-1 font-semibold">{tr.icon}</legend>
        <div className="flex flex-wrap gap-1.5">
          {RoleIcon.options.map((icon) => (
            <label key={icon} title={tr.iconName[icon]} className="flex size-9 cursor-pointer items-center justify-center rounded-md border border-line text-soft has-checked:border-ink has-checked:text-ink has-focus-visible:outline-2">
              <input type="radio" name="icon" className="sr-only" aria-label={tr.iconName[icon]} checked={value.icon === icon} onChange={() => set({ icon })} /><Icon name={icon} />
            </label>
          ))}
        </div>
      </fieldset>
      {error}
      <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onDone}>{tr.cancelEdit}</button><button className="btn-main" disabled={busy}>{tr.saveRole}</button></div>
    </form>
  );
}

export function PermissionSelect({ value, onChange }: { value: Permission; onChange: (value: Permission) => void }) {
  return (
    <select className="field w-full" value={value} onChange={(e) => onChange(e.target.value as Permission)}>
      {(Object.keys(tr.permissions) as Permission[]).map((p) => <option key={p} value={p}>{tr.permissions[p]}</option>)}
    </select>
  );
}

function Roles() {
  const client = useQueryClient();
  const { data: roles = [] } = useRoles();
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  const { run, busy, error } = useSubmit();
  if (editing) return <RoleForm role={editing === 'new' ? null : editing} roles={roles} onDone={() => setEditing(null)} />;
  const custom = roles.filter((r) => !r.builtin);
  const remove = (r: Role) => void run(async () => {
    await api.removeRole(r.id);
    await client.invalidateQueries({ queryKey: ['roles'] });
  });
  return (
    <div className="space-y-4">
      <p className="text-soft">{custom.length ? tr.rolesHint : `${tr.noRoles} ${tr.rolesHint}`}</p>
      <ul className="space-y-1">
        {custom.map((r) => (
          <li key={r.id} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2">
            <Icon name={r.icon} />
            <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{r.name}</span><span className="block truncate text-xs text-soft">{tr.kinds[r.kind === 'manager' ? 'manager' : 'specialist']}, {tr.tier[r.tier]}{r.instructions && `: ${r.instructions}`}</span></span>
            <button type="button" className={small} aria-label={tr.editRole(r.name)} title={tr.editRole(r.name)} onClick={() => setEditing(r)}><Icon name="pen" size={14} /></button>
            <button type="button" className={small} disabled={busy} aria-label={tr.removeRole(r.name)} title={tr.removeRole(r.name)} onClick={() => remove(r)}><Icon name="close" size={14} /></button>
          </li>
        ))}
      </ul>
      {error}
      <button type="button" className="btn-main" onClick={() => setEditing('new')}>{tr.newRole}</button>
    </div>
  );
}

function Templates({ workspace, close }: { workspace: Workspace; close: () => void }) {
  const { project, agents } = workspace;
  const client = useQueryClient();
  const { data: templates = [] } = useQuery({ queryKey: ['templates'], queryFn: api.templates });
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const { run, busy, error } = useSubmit();
  const reload = () => client.invalidateQueries({ queryKey: ['templates'] });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => { await api.saveTemplate(project.id, name.trim()); await reload(); }, () => setName(''));
  };
  return (
    <div className="space-y-4">
      <p className="text-soft">{tr.templatesHint}</p>
      <form onSubmit={submit} className="flex gap-2">
        <input className="field flex-1" required maxLength={60} aria-label={tr.templateName} placeholder={tr.templateName} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn-main" disabled={busy || !name.trim()}>{tr.saveTemplate} ({tr.templateSize(agents.length)})</button>
      </form>
      {templates.length === 0 && <p className="text-soft">{tr.noTemplates}</p>}
      <ul className="space-y-1">
        {templates.map((t) => (
          <li key={t.id} className="rounded-lg border border-line px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate"><b>{t.name}</b> <span className="text-xs text-soft">{tr.templateSize(t.agents)}</span></span>
              <button type="button" className="btn py-1" disabled={busy || project.sample} onClick={() => setConfirm(t.id)}>{tr.apply}</button>
              <button type="button" className={small} disabled={busy} aria-label={tr.removeTemplate(t.name)} title={tr.removeTemplate(t.name)} onClick={() => void run(async () => { await api.removeTemplate(t.id); await reload(); })}><Icon name="close" size={14} /></button>
            </div>
            {confirm === t.id && (
              <div className="mt-2 flex items-center gap-2"><span className="flex-1">{tr.applyConfirm(t.name)}</span>
                <button type="button" className="btn py-1" onClick={() => setConfirm(null)}>{tr.cancelEdit}</button>
                <button type="button" className="btn-main py-1" disabled={busy} onClick={() => void run(() => api.applyTemplate(project.id, t.id), close)}>{tr.yesApply}</button></div>
            )}
          </li>
        ))}
      </ul>
      {project.sample && <p className="text-xs text-soft">{tr.sampleTemplate}</p>}
      {error}
    </div>
  );
}

export function OrgDialogs({ workspace }: { workspace: Workspace }) {
  const dialog = useStore((s) => s.dialog);
  const setDialog = useStore((s) => s.setDialog);
  if (!dialog) return null;
  const close = () => setDialog(null);
  const title = dialog.kind === 'agent' ? (dialog.above ? tr.insertTitle : tr.addAgent) : tr[dialog.kind];
  return (
    <Dialog key={dialog.kind} title={title} onClose={close}>
      {dialog.kind === 'agent' ? <AgentForm workspace={workspace} managerId={dialog.managerId} above={dialog.above} close={close} />
        : dialog.kind === 'departments' ? <Departments workspace={workspace} />
          : dialog.kind === 'roles' ? <Roles /> : <Templates workspace={workspace} close={close} />}
    </Dialog>
  );
}

export const managersFor = (agent: Agent, agents: Agent[], below: Agent[]) =>
  agents.filter((a) => (agent.kind === 'specialist' ? canLead(a) : a.kind !== 'specialist') && a.id !== agent.id && !below.some((b) => b.id === a.id));

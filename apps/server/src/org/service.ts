import { randomUUID } from 'node:crypto';
import {
  canLead, CLAUDE_MODELS, isBelow, LEVEL_NAME, LEVEL_TIER, levelUnder, MAX_DEPTH, type Agent, type AgentModel, type CreateAgentBody, type CreateRoleBody, type Department, type LockedField, type Role,
  type Template, type UpdateAgentBody, type UpdateDepartmentBody, type UpdateProjectBody, type UpdateRoleBody, tx, type Lang,
} from '@orca/shared';
import type { Repository } from '../db/repository.ts';
import { conflict, notFound } from '../errors.ts';
import type { EventBus } from '../events/bus.ts';
import { agentId, agentName, departmentFor, freshContext, modelAt, newAgent, shortRole } from './demo.ts';
import { builtinRoles, DEPARTMENTS, roleName } from './roles.ts';
import { depthOf, isUnder } from './tree.ts';

const COLORS = ['#7fa8dc', '#8dbd9b', '#d58fb0', '#c9a36a', '#9d8fd0', '#6fb3b8', '#c98a7a'];
const FIELDS = ['name', 'departmentId', 'managerId', 'instructions', 'permission'] as const;

/** Şablondaki kimlikler dosya içi sıradır, uygulanırken projeye özgü kimlik alır. */
interface TemplateData {
  departments: { parent: number | null; name: string; color: string }[];
  agents: (Omit<Agent, 'id' | 'departmentId' | 'managerId' | 'context'> & { department: number | null; manager: number | null })[];
}

/** Kullanıcının organizasyon düzenlemeleri (mimari bölüm 4.4). Her değişiklik tek işlemde yazılır ve duyurulur. */
export class OrgService {
  readonly #repo: Repository;
  readonly #bus: EventBus;
  constructor(repo: Repository, bus: EventBus) {
    this.#repo = repo;
    this.#bus = bus;
  }

  #change<T>(projectId: string, work: () => T): T {
    return this.#bus.transaction(() => {
      const result = work();
      this.#bus.emit('org.changed', { projectId, runId: null, agentId: null, taskId: null }, {});
      return result;
    });
  }
  #project(id: string) {
    const project = this.#repo.project(id);
    if (!project) throw notFound('Proje');
    return project;
  }
  #agent(id: string) {
    const agent = this.#repo.agent(id);
    const team = agent ? this.#repo.agents(agent.projectId) : [];
    if (!agent || !team.some((a) => a.id === id)) throw notFound('Ajan');
    return { agent, team };
  }
  /** Süren işin planı ve görevleri ekibe bağlıdır, bu yüzden iş bitmeden kimse çıkarılmaz. */
  #idle(projectId: string) {
    if (this.#repo.openRun(projectId)) throw conflict(tx('Süren iş varken ekipten ajan çıkarılamaz. Önce işi bitir veya iptal et.', 'Agents cannot be removed while a run is in progress. Finish or cancel the run first.'));
  }
  #checkDepartment(projectId: string, id: string | null) {
    if (id && !this.#repo.departments(projectId).some((d) => d.id === id)) throw notFound('Departman');
  }
  #checkDepth(team: Agent[]) {
    if (team.some((a) => depthOf(team, a.id) > MAX_DEPTH)) throw conflict(tx(`Ekip en çok ${MAX_DEPTH} katman olabilir`, `The team can have at most ${MAX_DEPTH} layers`));
  }
  /** Kıdemli ajanın altında yalnızca daha düşük kıdemli uzman olur. */
  #checkLevels(team: Agent[]) {
    for (const a of team) {
      const boss = team.find((m) => m.id === a.managerId);
      if (boss?.kind !== 'specialist') continue;
      if (a.kind !== 'specialist') throw conflict(tx(`${boss.name} altına yönetici bağlanamaz`, `A manager cannot report to ${boss.name}`));
      if (!boss.level || !a.level || !isBelow(a.level, boss.level)) throw conflict(tx(`${a.name}, ${boss.name} altında çalışamaz. Alttaki ajanın kıdemi daha düşük olmalı`, `${a.name} cannot work under ${boss.name}. The agent below must be less senior`));
    }
  }
  #manager(team: Agent[], id: string) {
    const manager = team.find((a) => a.id === id);
    if (!manager) throw notFound('Yönetici');
    if (!canLead(manager)) throw conflict(tx(`${manager.name} bir uzman, altına ajan bağlanamaz. Önce kıdemini senior veya mid yap`, `${manager.name} is a specialist, so agents cannot report to it. Set its seniority to senior or mid first`));
    return manager;
  }

  /** Hazır adlar yeni dile çevrilir. Kullanıcının verdiği adlara dokunulmaz. */
  rename(from: Lang, to: Lang) {
    if (from === to) return;
    for (const { id: projectId } of this.#repo.projects()) this.#change(projectId, () => {
      for (const d of this.#repo.departments(projectId)) {
        const builtin = Object.values(DEPARTMENTS).find((b) => agentId(projectId, b.key) === d.id);
        if (builtin?.name[from] === d.name) this.#repo.updateDepartment({ ...d, name: builtin.name[to] });
      }
      for (const a of this.#repo.agents(projectId)) {
        const [before, after] = [roleName(a.roleId, from), roleName(a.roleId, to)];
        if (!before || !after || a.locked.includes('name')) continue;
        // Kıdem öneki ve sıra numarası korunur: "Senior Frontend 2".
        const [old, next] = a.level ? [shortRole(before), shortRole(after)] : [before, after];
        const prefix = a.level ? `${LEVEL_NAME[a.level]} ` : '';
        const rest = a.name.startsWith(prefix + old) ? a.name.slice(prefix.length + old.length) : null;
        if (rest !== null && /^( \d+)?$/.test(rest)) this.#repo.updateAgent({ ...a, name: prefix + next + rest });
      }
    });
  }

  updateProject(projectId: string, { autoTeam, budgetUsd, method, wipLimit }: UpdateProjectBody) {
    this.#project(projectId);
    this.#change(projectId, () => {
      if (autoTeam !== undefined) this.#repo.setAutoTeam(projectId, autoTeam);
      if (budgetUsd !== undefined) this.#repo.setBudget(projectId, budgetUsd);
      if (method !== undefined) this.#repo.setMethod(projectId, method);
      if (wipLimit !== undefined) this.#repo.setWipLimit(projectId, wipLimit);
    });
  }

  // Departmanlar

  createDepartment(o: { projectId: string; name: string; parentId: string | null; color?: string | undefined }): Department {
    this.#project(o.projectId);
    this.#checkDepartment(o.projectId, o.parentId);
    const used = this.#repo.departments(o.projectId);
    const color = o.color ?? COLORS.find((c) => !used.some((d) => d.color === c)) ?? COLORS[used.length % COLORS.length]!;
    const department = { id: agentId(o.projectId, `d-${randomUUID().slice(0, 8)}`), parentId: o.parentId, name: o.name, color };
    this.#change(o.projectId, () => this.#repo.insertDepartment(o.projectId, department));
    return department;
  }
  #department(id: string) {
    const projectId = this.#repo.projectOfDepartment(id);
    if (!projectId) throw notFound('Departman');
    const all = this.#repo.departments(projectId);
    return { projectId, all, department: all.find((d) => d.id === id)! };
  }
  updateDepartment(id: string, patch: UpdateDepartmentBody) {
    const { projectId, all, department } = this.#department(id);
    if (patch.parentId) {
      this.#checkDepartment(projectId, patch.parentId);
      for (let d = all.find((x) => x.id === patch.parentId); d; d = all.find((x) => x.id === d!.parentId)) {
        if (d.id === id) throw conflict(tx('Departman kendi altına taşınamaz', 'A department cannot be moved under itself'));
      }
    }
    this.#change(projectId, () => this.#repo.updateDepartment({ ...department, ...patch }));
  }
  removeDepartment(id: string) {
    const { projectId, department } = this.#department(id);
    this.#change(projectId, () => this.#repo.deleteDepartment(department));
  }

  // Ajanlar

  createAgent(o: CreateAgentBody): Agent {
    this.#project(o.projectId);
    const role = this.roles().find((r) => r.id === o.roleId);
    if (!role) throw notFound('Rol');
    const team = this.#repo.agents(o.projectId);
    const manager = this.#manager(team, o.managerId);
    const below = o.above === undefined ? undefined : team.find((a) => a.id === o.above && a.managerId === manager.id);
    if (o.above !== undefined && !below) throw conflict(tx('Bu bağlantı değişmiş, sayfayı yenileyip yeniden dene', 'This link has changed, refresh the page and try again'));
    if (below && role.kind !== 'manager') throw conflict(tx('Araya yalnızca yönetici eklenebilir', 'Only a manager can be inserted in between'));
    if (o.level && role.kind !== 'specialist') throw conflict(tx('Kıdem yalnızca uzmanlarda seçilir', 'Seniority applies to specialists only'));
    const level = role.kind === 'specialist' ? o.level ?? levelUnder(manager) : null;
    const departmentId = o.departmentId !== undefined ? o.departmentId : manager.departmentId ?? below?.departmentId ?? null;
    this.#checkDepartment(o.projectId, departmentId);
    const agent = { ...newAgent(this.#repo, o.projectId, role, team, manager, level), departmentId, ...(o.name && { name: o.name }) };
    const next = [...team.map((a) => (a.id === below?.id ? { ...a, managerId: agent.id } : a)), agent];
    this.#checkDepth(next);
    this.#checkLevels(next);
    this.#change(o.projectId, () => {
      if (o.departmentId === undefined) agent.departmentId ??= departmentFor(this.#repo, o.projectId, role.id);
      this.#repo.insertAgent(o.projectId, agent, this.#repo.nextPosition(o.projectId));
      if (below) this.#repo.updateAgent({ ...below, managerId: agent.id });
    });
    return agent;
  }

  updateAgent(id: string, { unlock = [], ...patch }: UpdateAgentBody) {
    const { agent, team } = this.#agent(id);
    const next = { ...agent, ...patch };
    if (patch.departmentId !== undefined) this.#checkDepartment(agent.projectId, patch.departmentId);
    if (patch.permission && agent.kind !== 'specialist') throw conflict(tx('Yetki yalnızca uzmanlarda seçilir', 'Permissions apply to specialists only'));
    if (patch.level && agent.kind !== 'specialist') throw conflict(tx('Kıdem yalnızca uzmanlarda seçilir', 'Seniority applies to specialists only'));
    if (patch.managerId !== undefined && patch.managerId !== agent.managerId) {
      if (agent.kind === 'orchestrator') throw conflict(tx('Orkestratör taşınamaz', 'The orchestrator cannot be moved'));
      const manager = this.#manager(team, patch.managerId);
      if (isUnder(team, manager.id, id)) throw conflict(tx(`${agent.name} kendi altındaki birine bağlanamaz`, `${agent.name} cannot report to someone below it`));
      this.#checkDepth(team.map((a) => (a.id === id ? next : a)));
      if (patch.level === undefined && agent.kind === 'specialist') next.level ??= levelUnder(manager);
      // Ajan yeni yöneticisinin departmanına geçer. Departmanı kullanıcı seçtiyse yerinde kalır.
      if (patch.departmentId === undefined && !agent.locked.includes('departmentId')) next.departmentId = manager.departmentId ?? agent.departmentId;
    }
    if (next.level !== agent.level) {
      const role = this.roles().find((r) => r.id === agent.roleId);
      next.tier = next.level ? LEVEL_TIER[next.level] : role?.tier ?? agent.tier;
      if (!agent.locked.includes('model')) next.model = modelAt(this.#repo, agent.connectionId, next.tier, agent.model);
      if (role && !agent.locked.includes('name') && patch.name === undefined) next.name = agentName(role.name, next.level, team.filter((a) => a.id !== id));
    }
    this.#checkLevels(team.map((a) => (a.id === id ? next : a)));
    const changed: LockedField[] = FIELDS.filter((f) => patch[f] !== undefined && patch[f] !== agent[f]);
    next.locked = [...new Set([...agent.locked, ...changed])].filter((f) => !unlock.includes(f));
    this.#change(agent.projectId, () => {
      this.#repo.updateAgent(next);
      if (next.model !== agent.model && next.connectionId) {
        const runId = this.#repo.openRun(agent.projectId)?.id ?? null;
        this.#bus.emit('agent.updated', { projectId: agent.projectId, runId, agentId: id }, { connectionId: next.connectionId, model: next.model });
      }
    });
  }

  /** Model kilitlenir, orkestratör artık değiştiremez. Çalışan oturum etkilenmez, sonraki oturumda geçerli olur. */
  setModel(id: string, choice: AgentModel) {
    const { agent } = this.#agent(id);
    if (!this.#repo.connection(choice.connectionId)) throw notFound('Bağlantı');
    this.#change(agent.projectId, () => {
      this.#repo.updateAgent({ ...agent, ...choice, locked: [...new Set<LockedField>([...agent.locked, 'model'])] });
      const runId = this.#repo.openRun(agent.projectId)?.id ?? null;
      this.#bus.emit('agent.updated', { projectId: agent.projectId, runId, agentId: id }, choice);
    });
  }

  /** Geçmişi bozulmasın diye kayıt silinmez, arşivlenir. Altındakiler bir üst yöneticiye bağlanır. */
  removeAgent(id: string) {
    const { agent, team } = this.#agent(id);
    if (agent.kind === 'orchestrator') throw conflict(tx('Orkestratör silinemez', 'The orchestrator cannot be deleted'));
    // Simülasyon senaryosu bu ajanlara kimlikleriyle görev verir.
    if (this.#project(agent.projectId).sample && agentId(agent.projectId, agent.roleId ?? '') === id) {
      throw conflict(tx('Örnek projenin başlangıç ekibi simülasyonda kullanılıyor, bu yüzden silinemez', 'The sample project’s initial team is used by the simulation, so it cannot be deleted'));
    }
    this.#idle(agent.projectId);
    this.#change(agent.projectId, () => {
      for (const a of team) if (a.managerId === id) this.#repo.updateAgent({ ...a, managerId: agent.managerId });
      this.#repo.archiveAgent(id);
    });
  }

  // Roller

  roles(): Role[] {
    return [...builtinRoles(), ...this.#repo.customRoles()];
  }
  createRole(body: CreateRoleBody): Role {
    this.#uniqueName(body.name);
    const role: Role = { id: `ozel-${randomUUID().slice(0, 8)}`, ...body, builtin: false };
    this.#repo.saveRole(this.#normal(role));
    return role;
  }
  /** Var olan ajanlar etkilenmez, değişiklik bundan sonra eklenenlerde geçerlidir. */
  updateRole(id: string, patch: UpdateRoleBody) {
    const role = this.#custom(id);
    if (patch.name) this.#uniqueName(patch.name, id);
    this.#repo.saveRole(this.#normal({ ...role, ...patch }));
  }
  removeRole(id: string) {
    this.#custom(id);
    if (this.#repo.openRuns().some((r) => r.mode === 'agent')) throw conflict(tx('Süren işin planı bu rolü kullanıyor olabilir. İş bitince sil.', 'The current run’s plan may use this role. Delete it when the run is done.'));
    this.#repo.deleteRole(id);
  }
  #normal(role: Role): Role {
    return role.kind === 'manager' ? { ...role, permission: 'readonly' } : role;
  }
  #custom(id: string) {
    if (builtinRoles().some((r) => r.id === id)) throw conflict(tx('Hazır roller değiştirilemez', 'Built-in roles cannot be changed'));
    const role = this.#repo.customRoles().find((r) => r.id === id);
    if (!role) throw notFound('Rol');
    return role;
  }
  #uniqueName(name: string, except?: string) {
    const same = (r: Role) => r.id !== except && r.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr');
    if (this.roles().some(same)) throw conflict(tx('Bu adda bir rol var', 'A role with this name already exists'));
  }

  // Şablonlar

  templates(): Template[] {
    return this.#repo.templates().map(({ data, ...t }) => ({ ...t, agents: (data as TemplateData).agents.length }));
  }
  saveTemplate(projectId: string, name: string): { id: string } {
    this.#project(projectId);
    if (this.#repo.templates().some((t) => t.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) throw conflict(tx('Bu adda bir şablon var', 'A template with this name already exists'));
    const departments = this.#repo.departments(projectId);
    const team = this.#repo.agents(projectId);
    const index = (list: { id: string }[], id: string | null) => (id ? list.findIndex((x) => x.id === id) : null);
    const data: TemplateData = {
      departments: departments.map((d) => ({ parent: index(departments, d.parentId), name: d.name, color: d.color })),
      // Bağlam ayarları projenin kendi dosyalarına bağlıdır, şablona girmez.
      agents: team.map(({ id, departmentId, managerId, context, ...a }) => (
        { ...a, department: index(departments, departmentId), manager: index(team, managerId) })),
    };
    const id = randomUUID();
    this.#repo.insertTemplate(id, name, data);
    return { id };
  }
  removeTemplate(id: string) {
    if (!this.#repo.deleteTemplate(id)) throw notFound('Şablon');
  }
  /** Projenin ekibini şablondakiyle değiştirir. Orkestratörün kaydı kalır, ayarları şablondan gelir. */
  applyTemplate(projectId: string, templateId: string) {
    if (this.#project(projectId).sample) throw conflict(tx('Örnek projenin ekibi simülasyona bağlı, şablon uygulanamaz', 'The sample project’s team is tied to the simulation, so templates cannot be applied'));
    const data = this.#repo.templates().find((t) => t.id === templateId)?.data as TemplateData | undefined;
    if (!data) throw notFound('Şablon');
    this.#idle(projectId);
    const old = this.#repo.agents(projectId);
    const head = old.find((a) => a.kind === 'orchestrator')!;
    const ids = data.agents.map((a) => (a.kind === 'orchestrator' ? head.id : agentId(projectId, `${a.roleId ?? 'ajan'}-${randomUUID().slice(0, 8)}`)));
    const departmentIds = data.departments.map(() => agentId(projectId, `d-${randomUUID().slice(0, 8)}`));
    this.#change(projectId, () => {
      for (const a of old) if (a.id !== head.id) this.#repo.archiveAgent(a.id);
      for (const d of this.#repo.departments(projectId)) this.#repo.deleteDepartment({ ...d, parentId: null });
      for (const i of parentsFirst(data.departments.map((d) => d.parent))) {
        const d = data.departments[i]!;
        this.#repo.insertDepartment(projectId, { id: departmentIds[i]!, parentId: d.parent === null ? null : departmentIds[d.parent]!, name: d.name, color: d.color });
      }
      for (const i of parentsFirst(data.agents.map((a) => a.manager))) {
        const { department, manager, ...rest } = data.agents[i]!;
        const agent: Agent = {
          // Kıdem eklenmeden önce kaydedilen şablonda bu alan yoktur.
          ...rest, level: (rest as Partial<Agent>).level ?? null, id: ids[i]!, context: freshContext(rest.kind),
          departmentId: department === null ? null : departmentIds[department]!, managerId: manager === null ? null : ids[manager]!,
        };
        // Şablondaki bağlantı silinmişse ajan rolünün varsayılan modeline döner.
        if (!agent.connectionId || !this.#repo.connection(agent.connectionId)) {
          Object.assign(agent, { connectionId: 'claude', model: CLAUDE_MODELS[agent.tier], locked: agent.locked.filter((f) => f !== 'model') });
        }
        if (agent.id === head.id) {
          this.#repo.updateAgent({ ...agent, context: head.context });
          this.#bus.emit('agent.updated', { projectId, runId: null, agentId: head.id }, { connectionId: agent.connectionId!, model: agent.model });
        } else this.#repo.insertAgent(projectId, agent, this.#repo.nextPosition(projectId));
      }
    });
  }
}

/** Yabancı anahtar için üst kayıt önce yazılır. */
function parentsFirst(parents: (number | null)[]): number[] {
  const depth = (i: number): number => (parents[i] == null ? 0 : depth(parents[i]) + 1);
  return parents.map((_, i) => i).sort((a, b) => depth(a) - depth(b));
}

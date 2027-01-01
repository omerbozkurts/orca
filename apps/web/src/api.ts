import type {
  AgentModel, AgentRecord, ApprovalDecision, Connection, ConnectionTest, ContextPatch, CreateAgentBody, CreateConnectionInput, CreateDepartmentBody, CreateRoleBody,
  DirectoryListing, FileContent, FileEntry, LoginStatus, ModelOption, RunHistory, RunSummary, Settings, Checks, GitPlace, GitState, LaunchState, Project, ProjectChecks, Role, RunDiff, Template, Tier, UpdateAgentBody, UpdateConnectionBody, UpdateProjectBody,
  UpdateDepartmentBody, UpdateRoleBody, Workspace,
} from '@orca/shared';
import { tr } from './tr.ts';

export const openSession = async () => {
  const res = await fetch('/api/session', { method: 'POST' });
  if (!res.ok) throw new Error(tr.sessionFailed);
};

/** `code`, hatanın yanında gösterilecek düğmeyi belirler. */
export class ApiError extends Error {
  readonly code: string | undefined;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

async function request<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    ...(body !== undefined && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  });
  // Sunucu yeniden başladıysa jeton değişmiştir.
  if (res.status === 401 && retry) {
    await openSession();
    return request(method, path, body, false);
  }
  const data: unknown = res.status === 204 ? undefined : await res.json().catch(() => undefined);
  if (!res.ok) {
    const failure = data as { error?: string; code?: string } | undefined;
    throw new ApiError(failure?.error ?? tr.requestFailed, failure?.code);
  }
  return data as T;
}

const e = encodeURIComponent;
export const api = {
  projects: () => request<Project[]>('GET', '/projects'),
  workspace: (id: string) => request<Workspace>('GET', `/projects/${e(id)}/org`),
  openProject: (path: string) => request<Project>('POST', '/projects', { path }),
  closeProject: (id: string) => request('POST', `/projects/${e(id)}/close`),
  directories: (path: string) => request<DirectoryListing>('GET', `/fs/directories?path=${e(path)}`),
  files: (id: string, path: string) => request<FileEntry[]>('GET', `/projects/${e(id)}/files?path=${e(path)}`),
  file: (id: string, path: string) => request<FileContent>('GET', `/projects/${e(id)}/file?path=${e(path)}`),
  connections: () => request<Connection[]>('GET', '/connections'),
  addConnection: (body: CreateConnectionInput) => request<Connection>('POST', '/connections', body),
  updateConnection: (id: string, body: UpdateConnectionBody) => request('PATCH', `/connections/${e(id)}`, body),
  removeConnection: (id: string) => request('DELETE', `/connections/${e(id)}`),
  login: (id: string) => request<LoginStatus>('GET', `/connections/${e(id)}/login`),
  startLogin: (id: string) => request<LoginStatus>('POST', `/connections/${e(id)}/login`),
  cancelLogin: (id: string) => request('DELETE', `/connections/${e(id)}/login`),
  testModel: (id: string, model: string) => request<ConnectionTest>('POST', `/connections/${e(id)}/test`, { model }),
  git: (id: string) => request<GitState>('GET', `/projects/${e(id)}/git`),
  setupGit: (id: string, place: GitPlace) => request('POST', `/projects/${e(id)}/git`, { place }),
  checks: (id: string) => request<ProjectChecks>('GET', `/projects/${e(id)}/checks`),
  saveChecks: (id: string, body: Checks) => request('PUT', `/projects/${e(id)}/checks`, body),
  launch: (id: string) => request<LaunchState>('GET', `/projects/${e(id)}/launch`),
  startLaunch: (id: string, command: string) => request<LaunchState>('POST', `/projects/${e(id)}/launch`, { command }),
  stopLaunch: (id: string) => request<LaunchState>('DELETE', `/projects/${e(id)}/launch`),
  runs: (projectId: string) => request<RunSummary[]>('GET', `/projects/${e(projectId)}/runs`),
  history: (runId: string) => request<RunHistory>('GET', `/runs/${e(runId)}/history`),
  settings: () => request<Settings>('GET', '/settings'),
  saveSettings: (body: Settings) => request('PUT', '/settings', body),
  diff: (runId: string) => request<RunDiff>('GET', `/runs/${e(runId)}/diff`),
  models: (id: string) => request<ModelOption[]>('GET', `/connections/${e(id)}/models`),
  setModel: (agentId: string, body: AgentModel) => request('PUT', `/agents/${e(agentId)}/model`, body),
  updateProject: (id: string, body: UpdateProjectBody) => request('PATCH', `/projects/${e(id)}`, body),
  addAgent: (body: CreateAgentBody) => request('POST', '/agents', body),
  updateAgent: (id: string, body: UpdateAgentBody) => request('PATCH', `/agents/${e(id)}`, body),
  removeAgent: (id: string) => request('DELETE', `/agents/${e(id)}`),
  addDepartment: (body: CreateDepartmentBody) => request('POST', '/departments', body),
  updateDepartment: (id: string, body: UpdateDepartmentBody) => request('PATCH', `/departments/${e(id)}`, body),
  removeDepartment: (id: string) => request('DELETE', `/departments/${e(id)}`),
  roles: () => request<Role[]>('GET', '/roles'),
  addRole: (body: CreateRoleBody) => request('POST', '/roles', body),
  updateRole: (id: string, body: UpdateRoleBody) => request('PATCH', `/roles/${e(id)}`, body),
  removeRole: (id: string) => request('DELETE', `/roles/${e(id)}`),
  templates: () => request<Template[]>('GET', '/templates'),
  saveTemplate: (projectId: string, name: string) => request('POST', '/templates', { projectId, name }),
  removeTemplate: (id: string) => request('DELETE', `/templates/${e(id)}`),
  applyTemplate: (projectId: string, templateId: string) => request('POST', `/projects/${e(projectId)}/template`, { templateId }),
  createRun: (projectId: string, text: string, options: { agentId?: string; allowDirty?: boolean } = {}) =>
    request('POST', `/projects/${e(projectId)}/runs`, { request: text, ...options }),
  control: (runId: string, action: 'pause' | 'resume' | 'cancel') => request('POST', `/runs/${e(runId)}/${action}`),
  message: (runId: string, content: string) => request('POST', `/runs/${e(runId)}/messages`, { content }),
  approve: (id: string, decision: ApprovalDecision, tiers?: Record<string, Tier>) => request('POST', `/approvals/${e(id)}`, { decision, ...(tiers && { tiers }) }),
  patchContext: (agentId: string, patch: ContextPatch) => request('PATCH', `/agents/${e(agentId)}/context`, patch),
  compact: (agentId: string) => request('POST', `/agents/${e(agentId)}/context/compact`),
  record: (agentId: string) => request<AgentRecord>('GET', `/agents/${e(agentId)}/record`),
  clear: (agentId: string) => request('POST', `/agents/${e(agentId)}/context/clear`),
  clearFinished: (projectId: string) => request('POST', `/projects/${e(projectId)}/context/clear-finished`),
};

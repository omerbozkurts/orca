import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CLAUDE_MODELS, tierModels, type Agent, type AgentContext, type AgentKind, type AgentModel, type ContextItem, LEVEL_NAME, LEVEL_TIER, type Level, type Role, type Tier } from '@orca/shared';
import type { Repository } from '../db/repository.ts';
import type { EventBus } from '../events/bus.ts';
import { DEPARTMENTS, roles } from './roles.ts';

const item = (kind: ContextItem['kind'], name: string, tokens: number): ContextItem => ({
  id: `${kind}:${name}`, kind, name, tokens, uses: 0, enabled: true, locked: kind === 'system' || kind === 'tools',
});

/** Örnek değerler. Faz 2'de gerçek oturumun dökümüyle değişir. */
function demoContext(kind: AgentKind, extra: ContextItem[]): AgentContext {
  return {
    windowTokens: 200_000,
    messageTokens: 0,
    items: [
      item('system', 'Sistem talimatı', 3_200),
      item('tools', 'Temel araçlar', kind === 'specialist' ? 14_600 : 6_100),
      item('memory', 'CLAUDE.md', 2_400),
      ...extra,
      item('skill', 'pdf-raporu', 1_150),
      item('skill', 'e-tablo', 1_320),
    ],
    autoCompact: true,
    compactWindow: 160_000,
    autoClear: false,
  };
}

const github = () => item('mcp', 'github', 8_700);
const browser = () => item('mcp', 'tarayici', 11_400);

interface Seed {
  key: string; name: string; icon: string; kind: AgentKind; tier: Tier;
  dep: string | null; boss: string | null; extra: ContextItem[];
}
const team: Seed[] = [
  { key: 'orkestrator', name: 'Orkestratör', icon: 'compass', kind: 'orchestrator', tier: 'strong', dep: null, boss: null, extra: [item('skill', 'is-planlama', 1_900), github()] },
  { key: 'tasarim-y', name: 'Tasarım Yöneticisi', icon: 'layers', kind: 'manager', tier: 'strong', dep: 'tasarim', boss: 'orkestrator', extra: [item('skill', 'tasarim-inceleme', 1_600), browser()] },
  { key: 'yazilim-y', name: 'Yazılım Yöneticisi', icon: 'layers', kind: 'manager', tier: 'strong', dep: 'yazilim', boss: 'orkestrator', extra: [item('skill', 'mimari-karar', 2_050), github()] },
  { key: 'kalite-y', name: 'Kalite Yöneticisi', icon: 'layers', kind: 'manager', tier: 'strong', dep: 'kalite', boss: 'orkestrator', extra: [item('skill', 'kalite-raporu', 1_450), github()] },
  { key: 'uiux', name: 'UI/UX Tasarımcısı', icon: 'pen', kind: 'specialist', tier: 'balanced', dep: 'tasarim', boss: 'tasarim-y', extra: [item('skill', 'arayuz-tasarimi', 3_100), browser()] },
  { key: 'backend', name: 'Backend Geliştirici', icon: 'server', kind: 'specialist', tier: 'balanced', dep: 'yazilim', boss: 'yazilim-y', extra: [item('skill', 'api-tasarimi', 2_300), github(), browser()] },
  { key: 'frontend', name: 'Frontend Geliştirici', icon: 'window', kind: 'specialist', tier: 'balanced', dep: 'yazilim', boss: 'yazilim-y', extra: [item('skill', 'react-bilesen', 2_700), github(), browser()] },
  { key: 'test', name: 'Test Mühendisi', icon: 'flask', kind: 'specialist', tier: 'balanced', dep: 'kalite', boss: 'kalite-y', extra: [item('skill', 'test-yazimi', 2_200), browser()] },
  { key: 'inceleyici', name: 'Kod İnceleyici', icon: 'search', kind: 'specialist', tier: 'strong', dep: 'kalite', boss: 'kalite-y', extra: [item('skill', 'kod-inceleme', 2_600), github()] },
];

export const DEMO_PROJECT = 'demo';
export const agentId = (projectId: string, key: string) => `${projectId}:${key}`;
export const demoAgentId = (key: string) => agentId(DEMO_PROJECT, key);

export const freshContext = (kind: AgentKind): AgentContext => ({ ...demoContext(kind, []), items: [] });

/** "Senior Frontend", "Junior Frontend 2". Aynı adda ajan varsa numara alır. */
export function agentName(role: string, level: Level | null, team: Agent[]) {
  const base = level ? `${LEVEL_NAME[level]} ${role.replace(/ Geliştirici$/, '')}` : role;
  let name = base;
  for (let i = 2; team.some((a) => a.name === name); i++) name = `${base} ${i}`;
  return name;
}

/** Bağlantının bu seviyedeki modeli, eşlenmemişse `fallback`. */
export function modelAt(repo: Repository, connectionId: string | null, tier: Tier, fallback: string) {
  const connection = connectionId ? repo.connection(connectionId) : undefined;
  return connection ? tierModels(connection)[tier] ?? fallback : CLAUDE_MODELS[tier];
}

/** Rolden yeni ajan. `choice` yoksa yöneticisinin bağlantısıyla başlar. Kıdemi varsa model seviyesini kıdem belirler. */
export function newAgent(repo: Repository, projectId: string, role: Role, team: Agent[], manager: Agent, level: Level | null = null, choice?: AgentModel): Agent {
  const tier = level ? LEVEL_TIER[level] : role.tier;
  const connection = manager.connectionId ? repo.connection(manager.connectionId) : undefined;
  return {
    id: agentId(projectId, `${role.id}-${randomUUID().slice(0, 8)}`), departmentId: manager.departmentId, managerId: manager.id, roleId: role.id,
    name: agentName(role.name, level, team), icon: role.icon, kind: role.kind, tier, level, model: choice?.model ?? modelAt(repo, manager.connectionId, tier, manager.model), connectionId: choice?.connectionId ?? connection?.id ?? 'claude', context: freshContext(role.kind),
    instructions: role.instructions, permission: role.permission, locked: [],
  };
}

/** Hazır yöneticinin departmanı, yoksa açılır. */
export function departmentFor(repo: Repository, projectId: string, roleId: string): string | null {
  const department = DEPARTMENTS[roleId];
  if (!department) return null;
  const { key, name, color } = department;
  const existing = repo.departments(projectId).find((d) => d.id === agentId(projectId, key) || d.name === name);
  if (existing) return existing.id;
  repo.insertDepartment(projectId, { id: agentId(projectId, key), parentId: null, name, color });
  return agentId(projectId, key);
}

/** Planla ekibe katılan ajan. */
export function hire(repo: Repository, projectId: string, role: Role, managerId: string, level: Level | null = null, choice?: AgentModel): Agent {
  const agent = newAgent(repo, projectId, role, repo.agents(projectId), repo.agent(managerId)!, level, choice);
  agent.departmentId ??= departmentFor(repo, projectId, role.id);
  repo.insertAgent(projectId, agent, repo.nextPosition(projectId));
  return agent;
}

/** Yeni projede yalnızca orkestratör vardır, ekibi işe göre o kurar. */
export const seedOrchestrator = (repo: Repository, projectId: string) => { insertSeeds(repo, projectId, team.slice(0, 1), false); };

/** Simülasyonun hazır ekibi. */
export function seedTeam(repo: Repository, projectId: string, sample = false) {
  for (const s of team) departmentFor(repo, projectId, s.key);
  insertSeeds(repo, projectId, team, sample);
}

function insertSeeds(repo: Repository, projectId: string, seeds: Seed[], sample: boolean) {
  const idOf = (key: string) => agentId(projectId, key);
  seeds.forEach((s, position) => {
    const agent: Agent = {
      id: idOf(s.key),
      departmentId: s.dep && idOf(`d-${s.dep}`),
      managerId: s.boss && idOf(s.boss),
      roleId: s.key,
      name: s.name, icon: s.icon, kind: s.kind, tier: s.tier, level: null, model: CLAUDE_MODELS[s.tier], connectionId: 'claude',
      instructions: '', permission: roles.find((r) => r.id === s.key)?.permission ?? 'readonly', locked: [],
      context: { ...demoContext(s.kind, s.extra), ...(!sample && { items: [] }) },
    };
    repo.insertAgent(projectId, agent, position);
  });
}

const sampleFiles: Record<string, string> = {
  'README.md': '# Web sitem\n\nOrca simülasyonunun kullandığı örnek proje. Simülasyon yalnızca bu klasöre dosya yazar.\n',
  'package.json': '{\n  "name": "web-sitem",\n  "private": true,\n  "type": "module"\n}\n',
  'src/App.tsx': "import { Menu } from './Menu';\n\nexport function App() {\n  return (\n    <main>\n      <Menu />\n      <h1>Hoş geldin</h1>\n    </main>\n  );\n}\n",
  'src/Menu.tsx': "const links = [{ href: '/', label: 'Ana sayfa' }];\n\nexport function Menu() {\n  return (\n    <nav>\n      {links.map((l) => <a key={l.href} href={l.href}>{l.label}</a>)}\n    </nav>\n  );\n}\n",
  'server/index.ts': "import { createServer } from 'node:http';\n\nexport const server = createServer((_req, res) => {\n  res.end('ok');\n});\n",
};

export function writeSampleFile(root: string, path: string, content: string) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

export function seedDemo(repo: Repository, bus: EventBus, root: string) {
  for (const [path, content] of Object.entries(sampleFiles)) {
    if (!existsSync(join(root, path))) writeSampleFile(root, path, content);
  }
  bus.transaction(() => {
    const existing = repo.project(DEMO_PROJECT);
    if (!existing) {
      repo.insertProject({ id: DEMO_PROJECT, name: 'web-sitem (örnek)', path: root, sample: true });
      seedTeam(repo, DEMO_PROJECT, true);
      repo.setProjectOpen(DEMO_PROJECT, true);
    } else if (!existing.sample || existing.path !== root) {
      if (!existing.sample) repo.setProjectOpen(DEMO_PROJECT, true);
      repo.setSampleProject(DEMO_PROJECT, root);
    }
  });
}

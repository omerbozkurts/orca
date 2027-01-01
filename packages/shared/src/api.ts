import { z } from 'zod';
import type { AgentContext } from './context.ts';
import { Tier, type AgentKind, type Department, type Project, type RunStatus } from './domain.ts';
import { ApprovalDecision, type OrcaEvent } from './events.ts';
import { Lang } from './lang.ts';
import type { Level, LockedField, Permission } from './org.ts';

export interface Agent {
  id: string;
  departmentId: string | null;
  managerId: string | null;
  roleId: string | null;
  name: string;
  icon: string;
  kind: AgentKind;
  tier: Tier;
  /** Yalnızca uzmanlarda. Boşsa ajan kıdemsizdir, modeli göreve göre seçilebilir. */
  level: Level | null;
  model: string;
  connectionId: string | null;
  context: AgentContext;
  /** Hazır istemlere eklenen, kullanıcının yazdığı talimat. */
  instructions: string;
  permission: Permission;
  locked: LockedField[];
}

export interface Workspace {
  project: Project;
  departments: Department[];
  agents: Agent[];
  /** Son işin ilk olayından bir önceki sıra. Arayüz buradan itibaren olayları ister. */
  afterSeq: number;
}

/** Bütün projelerde geçerli sınırlar. */
export const Settings = z.strictObject({
  maxSessions: z.number().int().min(1).max(20),
  maxPerProvider: z.number().int().min(1).max(20),
  /** Kotası dolan ajan başka bir hazır bağlantıya geçer. */
  autoSwitch: z.boolean().default(true),
  language: Lang.default('tr'),
});
export type Settings = z.infer<typeof Settings>;
export const DEFAULT_SETTINGS: Settings = { maxSessions: 4, maxPerProvider: 3, autoSwitch: true, language: 'tr' };

/** Ajanın görev tanımını ve işlerini anlatan Markdown dosyası. */
export interface AgentRecord { path: string; content: string }

/** Geçmiş listesindeki bir iş. */
export interface RunSummary {
  id: string; request: string; status: RunStatus; simulated: boolean; createdAt: string; endedAt: string | null;
  tasks: { total: number; done: number; failed: number };
  agents: number; tokens: number; costUsd: number;
}
/** Tekrar oynatma için gereken her şey. Ajanlar bugünkü adlarıyla gelir, arşivdekiler dahildir. */
export interface RunHistory { summary: RunSummary; events: OrcaEvent[]; agents: Agent[]; departments: Department[] }

export const CreateRunBody = z.strictObject({
  request: z.string().trim().min(1).max(4000),
  /** Örnek proje dışında işi tek başına yapacak uzman. Boşsa orkestratör ekibe dağıtır. */
  agentId: z.string().optional(),
  /** Commit edilmemiş değişiklikler varken son commit'ten başlamayı kabul eder. */
  allowDirty: z.boolean().default(false),
});
/** `project`: depo projede kurulur. `orca`: projeye git eklenmez, takip deposu Orca'nın veri klasöründe durur. */
export const SetupGitBody = z.strictObject({ place: z.enum(['project', 'orca']) });
export type GitPlace = z.infer<typeof SetupGitBody>['place'];
export const OpenProjectBody = z.strictObject({ path: z.string().trim().min(1).max(1000) });
export const MessageBody = z.strictObject({ content: z.string().trim().min(1).max(4000) });
export const ApprovalBody = z.strictObject({
  decision: ApprovalDecision,
  /** Plan onayında kullanıcının görev başına seçtiği seviye. Anahtar, plandaki görev kimliğidir. */
  tiers: z.record(z.string(), Tier).optional(),
});

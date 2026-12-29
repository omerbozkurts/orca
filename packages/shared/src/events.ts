import { z } from 'zod';
import { AgentModel } from './connections.ts';
import { AgentContext } from './context.ts';
import { ArtifactRef, RunStatus, TaskStatus, Tier } from './domain.ts';
import type { FileChange } from './files.ts';
import { QualityReport } from './quality.ts';

export const HandoffKind = z.enum(['assign', 'deliver', 'revise', 'question', 'answer', 'escalate']);
export type HandoffKind = z.infer<typeof HandoffKind>;

export const HandoffPayload = z.object({
  fromAgentId: z.string(),
  toAgentId: z.string(),
  kind: HandoffKind,
  title: z.string(),
  summary: z.string(),
  artifacts: z.array(ArtifactRef),
});
export type HandoffPayload = z.infer<typeof HandoffPayload>;

export const ApprovalKind = z.enum(['clarification', 'plan', 'permission', 'checks', 'escalation', 'final']);
export type ApprovalKind = z.infer<typeof ApprovalKind>;
export const ApprovalDecision = z.enum(['approved', 'approved_run', 'rejected']);
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;

/** Plan onayında şemada ve sohbette gösterilen öneri. */
export const PlanPreview = z.object({
  tasks: z.array(z.object({
    id: z.string(), agentId: z.string(), agentName: z.string(), title: z.string(), after: z.array(z.number()),
    /** Yöneticinin görevinde seviye seçilmez, bu yüzden boştur. */
    tier: Tier.nullable(), model: z.string(), modelReason: z.string(),
    sprint: z.number().optional(),
  })),
  newAgents: z.array(z.object({
    id: z.string(), name: z.string(), icon: z.string(), managerId: z.string(), managerName: z.string(),
    reason: z.string(), model: z.string(),
    /** Orca bağlantıyı seçtiyse doludur. Boşsa ajan yöneticisinin bağlantısını kullanır. */
    connectionId: z.string().optional(), connection: z.string().optional(),
  })),
  /** Keşif planından sonra ikinci bir yapım planı gelir. */
  stage: z.enum(['discovery', 'build']).default('build'),
  /** Geçmiş işlerden kaba token aralığı. Yeterli geçmiş yoksa boştur. */
  estimate: z.object({ low: z.number(), high: z.number(), runs: z.number() }).optional(),
});
export type PlanPreview = z.infer<typeof PlanPreview>;

const payloads = {
  'run.created': z.object({ request: z.string(), simulated: z.boolean() }),
  /** `until`: Orca kapanınca duran işte son çalışılan an. Kapalı geçen süre çalışma sayılmaz. */
  'run.status_changed': z.object({ from: RunStatus, to: RunStatus, until: z.string().optional() }),
  'task.created': z.object({
    title: z.string(),
    goal: z.string(),
    parentId: z.string().nullable(),
    dependsOn: z.array(z.string()),
    acceptanceCriteria: z.array(z.string()),
    complexity: z.number().int().min(1).max(5),
    /** Yalnızca Scrum ile yürüyen işlerde bulunur. */
    sprint: z.number().int().positive().optional(),
  }),
  'task.status_changed': z.object({ from: TaskStatus, to: TaskStatus }),
  /** Beklediği görev bölündü, artık onun parçalarını bekliyor. */
  'task.updated': z.object({ dependsOn: z.array(z.string()) }),
  /** Başlamamış görevlerin tahmini takvimi. Her plan değişiminde baştan hesaplanır, başlayan görevin planı değişmez. */
  'plan.scheduled': z.object({
    tasks: z.array(z.object({ taskId: z.string(), start: z.string(), end: z.string() })),
    /** Tahminin dayandığı geçmiş görev sayısı. Sıfırsa varsayılan süre kullanılmıştır. */
    samples: z.number().int().nonnegative(),
  }),
  'handoff.sent': HandoffPayload,
  'session.started': z.object({ sessionId: z.string(), model: z.string() }),
  'session.activity': z.object({ text: z.string() }),
  /** Ajanın üzerinde çalıştığı dosya veya klasör. */
  'file.activity': z.object({ path: z.string(), changed: z.boolean() }),
  'agent.updated': AgentModel,
  /** Onaylanan planla ekibe katılan ajan. */
  'agent.created': z.object({ name: z.string() }),
  /** Kullanıcı organizasyonu değiştirdi, arayüz ekibi yeniden okur. */
  'org.changed': z.object({}),
  /** Yöneticinin kendi görevi dışındaki işi: inceleme veya birleştirme. */
  'agent.busy': z.object({ busy: z.boolean(), text: z.string() }),
  'session.message': z.object({ author: z.enum(['user', 'orchestrator']), content: z.string() }),
  'session.usage': z.object({
    /** İnceleme gibi görev oturumu dışındaki çağrılarda boştur. */
    sessionId: z.string().nullable(),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    /** Tahmini ücret. Abonelikte ve fiyatı bilinmeyen modelde yoktur. */
    costUsd: z.number().nonnegative().optional(),
  }),
  'session.ended': z.object({ sessionId: z.string(), status: z.enum(['completed', 'cancelled', 'failed']) }),
  /** Oturumdan uzun süredir ses yok. Sonraki olay uyarıyı kaldırır. */
  'session.silent': z.object({ minutes: z.number() }),
  'approval.requested': z.object({
    approvalId: z.string(), kind: ApprovalKind, title: z.string(), detail: z.string(),
    plan: PlanPreview.optional(),
  }),
  'approval.resolved': z.object({ approvalId: z.string(), decision: ApprovalDecision }),
  /** Her kalite turunun sonucu. Son olay geçerli rapordur. */
  'quality.reported': QualityReport,
  'context.updated': z.object({
    reason: z.enum(['usage', 'settings', 'compact', 'auto_compact', 'clear', 'auto_clear']),
    context: AgentContext,
  }),
} as const;

export type EventType = keyof typeof payloads;
export type EventPayload<T extends EventType> = z.infer<(typeof payloads)[T]>;

interface EventMeta {
  seq: number;
  id: string;
  projectId: string;
  runId: string | null;
  ts: string;
  agentId: string | null;
  taskId: string | null;
}
export type OrcaEvent = { [T in EventType]: EventMeta & { type: T; payload: EventPayload<T> } }[EventType];

export function parsePayload<T extends EventType>(type: T, payload: unknown): EventPayload<T> {
  return payloads[type].parse(payload) as EventPayload<T>;
}

export type ServerMessage =
  /** `lastSeq` ve öncesi geçmiştir: arayüz bunlar için hüzme oynatmaz. */
  | { type: 'hello'; lastSeq: number }
  | { type: 'event'; event: OrcaEvent }
  /** Orca açıldığından beri değişen dosyaların tam listesi. */
  | { type: 'files'; changes: FileChange[] };

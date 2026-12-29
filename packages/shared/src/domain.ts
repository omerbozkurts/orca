import { z } from 'zod';

export const RunStatus = z.enum([
  'draft', 'analyzing', 'awaiting_plan_approval', 'running', 'integrating', 'quality',
  'awaiting_final_approval', 'completed', 'paused', 'failed', 'cancelled',
]);
export type RunStatus = z.infer<typeof RunStatus>;

export const TaskStatus = z.enum([
  'pending', 'ready', 'running', 'waiting_children', 'waiting_approval', 'reviewing',
  'revision', 'done', 'failed', 'cancelled',
]);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const TERMINAL_RUN: readonly RunStatus[] = ['completed', 'failed', 'cancelled'];
/** Başarısız görev bitmiş sayılmaz: yönetici veya kullanıcı onu yeniden başlatır, böler ya da iptal eder. */
export const TERMINAL_TASK: readonly TaskStatus[] = ['done', 'cancelled'];
export const isRunOver = (s: RunStatus) => TERMINAL_RUN.includes(s);
export const isTaskOver = (s: TaskStatus) => TERMINAL_TASK.includes(s);

export const Tier = z.enum(['expert', 'strong', 'balanced', 'fast']);
export type Tier = z.infer<typeof Tier>;

export const AgentKind = z.enum(['orchestrator', 'manager', 'specialist']);
export type AgentKind = z.infer<typeof AgentKind>;

export const ArtifactRef = z.object({
  id: z.string(),
  kind: z.enum(['commit', 'report', 'design', 'test']),
  title: z.string(),
});
export type ArtifactRef = z.infer<typeof ArtifactRef>;

/** Ekibin çalışma biçimi. Kanban aynı anda süren görevi sınırlar, Scrum işi sırayla biten sprintlere böler. */
export const Method = z.enum(['free', 'kanban', 'scrum']);
export type Method = z.infer<typeof Method>;
export const DEFAULT_WIP = 3;

export interface Project {
  id: string;
  name: string;
  path: string;
  /** Sekmesi açık mı? */
  open: boolean;
  /** Simülasyonun dosya yazabildiği tek proje. */
  sample: boolean;
  /** Orkestratörün ekibe eklediği ajanlar ayrıca sorulmaz. */
  autoTeam: boolean;
  /** Bir işin API harcaması için dolar sınırı. */
  budgetUsd: number | null;
  method: Method;
  /** Kanban'da aynı anda sürebilecek görev sayısı. */
  wipLimit: number;
}
export interface Department { id: string; parentId: string | null; name: string; color: string }

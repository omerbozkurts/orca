import { z } from 'zod';
import { AgentKind, Method, Tier } from './domain.ts';
import { tx } from './lang.ts';

/** Uzmanın görev sırasında yapabildikleri (mimari bölüm 13). Orkestratör ve yöneticinin yetkisini motor belirler. */
export const Permission = z.enum(['readonly', 'reviewer', 'developer']);
export type Permission = z.infer<typeof Permission>;

/** Kullanıcının değiştirdiği alanlar. Orkestratör bunların üzerine yazamaz. */
export const LockedField = z.enum(['name', 'departmentId', 'managerId', 'model', 'instructions', 'permission']);
export type LockedField = z.infer<typeof LockedField>;

/** Bir ajanın en çok kaç katman altta olabileceği. Orkestratör birinci katmandır. */
export const MAX_DEPTH = 5;

/** Uzmanın kıdemi. Kıdemli ajan kendi seviyesinin modeliyle çalışır, altına daha düşük kıdem bağlanabilir. */
export const Level = z.enum(['senior', 'mid', 'junior']);
export type Level = z.infer<typeof Level>;
export const LEVEL_NAME: Record<Level, string> = { senior: 'Senior', mid: 'Mid', junior: 'Junior' };
export const LEVEL_TIER: Record<Level, Tier> = { senior: 'strong', mid: 'balanced', junior: 'fast' };
export const isBelow = (a: Level, b: Level) => Level.options.indexOf(a) > Level.options.indexOf(b);
/** Altına ajan bağlanabilir mi? Orkestratör, yönetici, senior ve mid. */
export const canLead = (a: { kind: AgentKind; level: Level | null }) => a.kind !== 'specialist' || a.level === 'senior' || a.level === 'mid';
/** Kıdemli bir ajanın altına eklenenin varsayılan kıdemi. */
export const levelUnder = (boss: { level: Level | null }): Level | null => (boss.level === 'senior' ? 'mid' : boss.level ? 'junior' : null);

export const RoleIcon = z.enum(['layers', 'pen', 'server', 'window', 'flask', 'search', 'board', 'cycle', 'target', 'chart', 'chip', 'cloud', 'shield', 'text']);
export type RoleIcon = z.infer<typeof RoleIcon>;

/** Hazır rollerin alanı. Rol listeleri buna göre gruplanır. */
export type RoleArea = 'product' | 'design' | 'software' | 'data' | 'ops' | 'quality' | 'docs';

export interface Role {
  id: string;
  name: string;
  icon: string;
  kind: AgentKind;
  tier: Tier;
  instructions: string;
  permission: Permission;
  builtin: boolean;
  /** Kullanıcının tanımladığı rolde yoktur. */
  area?: RoleArea;
}
export interface Template { id: string; name: string; agents: number; createdAt: string }

const name = z.string().trim().min(1).max(60).refine((v) => !/[\r\n]/.test(v), { error: () => tx('Ad tek satır olmalı', 'The name must be a single line') });
const instructions = z.string().trim().max(4000);
const color = z.string().regex(/^#[0-9a-f]{6}$/i, { error: () => tx('Geçersiz renk', 'Invalid color') });

const roleFields = {
  name, icon: RoleIcon, kind: AgentKind.exclude(['orchestrator']), tier: Tier, instructions, permission: Permission,
};
export const CreateRoleBody = z.strictObject(roleFields);
export type CreateRoleBody = z.infer<typeof CreateRoleBody>;
export const UpdateRoleBody = z.strictObject(roleFields).partial();
export type UpdateRoleBody = z.infer<typeof UpdateRoleBody>;

export const CreateDepartmentBody = z.strictObject({ projectId: z.string(), name, parentId: z.string().nullable().default(null), color: color.optional() });
export type CreateDepartmentBody = z.input<typeof CreateDepartmentBody>;
export const UpdateDepartmentBody = z.strictObject({ name, parentId: z.string().nullable(), color }).partial();
export type UpdateDepartmentBody = z.infer<typeof UpdateDepartmentBody>;

export const CreateAgentBody = z.strictObject({
  projectId: z.string(), roleId: z.string(), managerId: z.string(),
  name: name.optional(),
  departmentId: z.string().nullable().optional(),
  level: Level.nullable().optional(),
  /** Doluysa yeni yönetici, `managerId` ile bu ajanın arasına girer. */
  above: z.string().optional(),
});
export type CreateAgentBody = z.infer<typeof CreateAgentBody>;
export const UpdateAgentBody = z.strictObject({
  name, departmentId: z.string().nullable(), managerId: z.string(), instructions, permission: Permission, level: Level.nullable(),
  /** Bu alanlar yeniden orkestratörün kararına bırakılır. */
  unlock: z.array(LockedField),
}).partial();
export type UpdateAgentBody = z.infer<typeof UpdateAgentBody>;

export const UpdateProjectBody = z.strictObject({
  autoTeam: z.boolean(),
  /** Bir işin API harcaması için dolar sınırı. Boşsa sınır yoktur. */
  budgetUsd: z.number().positive().max(100_000).nullable(),
  method: Method,
  wipLimit: z.number().int().min(1).max(20),
}).partial();
export type UpdateProjectBody = z.infer<typeof UpdateProjectBody>;
export const SaveTemplateBody = z.strictObject({ projectId: z.string(), name });
export const ApplyTemplateBody = z.strictObject({ templateId: z.string() });

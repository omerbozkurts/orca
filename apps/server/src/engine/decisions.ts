import { canLead, isBelow, isBlocking, Level, MAX_DEPTH, Severity, Tier, type Agent, type Role } from '@orca/shared';
import { z } from 'zod';
import { DISCOVERY_ROLES, roles as builtin } from '../org/roles.ts';
import { tierProblem } from '../org/tiers.ts';
import { depthOf } from '../org/tree.ts';

export const MAX_TASKS = 50;
export const MAX_NEW_AGENTS = 12;

const PlanTask = z.object({
  id: z.string().min(1).describe('Bu plan içindeki kısa kimlik, ör. "a"'),
  agentId: z.string().describe('Görevi alacak ajanın kimliği'),
  dependsOn: z.array(z.string()).describe('Önce bitmesi gereken görevlerin kimlikleri'),
  title: z.string().min(1).describe('En çok 60 karakter'),
  goal: z.string().min(1).describe('Beklenen sonuç'),
  context: z.string().describe('Ajanın bilmesi gereken her şey. Ajan bu konuşmayı görmez'),
  acceptanceCriteria: z.array(z.string()).describe('Kontrol edilebilir maddeler'),
  fileScope: z.array(z.string()).describe('Değişmesi beklenen yollar, ör. "src/api/**"'),
  complexity: z.number().int().min(1).max(5),
  tier: Tier.exclude(['expert']).optional().describe('Uzmanın bu görevdeki model seviyesi. Karmaşıklık 1: fast, 2-3: balanced, 4-5: strong'),
  tierReason: z.string().optional().describe('Seviye karmaşıklığın gösterdiğinden farklıysa nedeni'),
  risky: z.boolean().optional().describe('Ödeme, kimlik doğrulama veya veri silme içeriyorsa true'),
});
const RunTask = PlanTask.extend({
  sprint: z.number().int().min(1).max(12).optional().describe('Yalnızca Scrum uygulanan projede: görevin sprint numarası, 1’den başlar'),
});
export type PlanTask = z.infer<typeof RunTask>;

export const ManagerPlan = z.object({
  summary: z.string().describe('Yaklaşım ve teknik kararlar, birkaç cümle'),
  tasks: z.array(PlanTask),
});
export const RunPlan = ManagerPlan.extend({
  tasks: z.array(RunTask),
  stage: z.enum(['discovery', 'build']).optional().describe('discovery: yalnızca araştırma ve mimari, sonuçları gelince yapım planını verirsin. build: işin kendisi'),
  questions: z.array(z.string()).describe('Yanıtı olmadan ilerlenemeyecek sorular, yoksa boş'),
  newAgents: z.array(z.object({
    id: z.string().min(1).describe('Görevlerde agentId olarak kullanılacak geçici kimlik'),
    roleId: z.string(), managerId: z.string().describe('Bağlanacağı ajanın kimliği. Bu listedeki başka bir yeni ajanın geçici kimliği de olabilir'), reason: z.string(),
    level: Level.optional().describe('Yalnızca uzmanlarda: senior, mid veya junior. Tek uzman yetiyorsa boş bırak'),
    connectionId: z.string().optional().describe('Ajanın kullanacağı bağlantının kimliği. Yalnızca sana bağlantı listesi verildiyse yaz'),
    model: z.string().optional().describe('Boş bırak, Orca doldurur'),
  })).describe('Yalnızca mevcut ekipte uygun ajan yoksa'),
});
export type RunPlan = z.infer<typeof RunPlan>;

export const TaskResult = z.object({
  status: z.enum(['completed', 'blocked']),
  summary: z.string().describe('Ne yapıldığı, birkaç kısa cümle'),
  openIssues: z.array(z.string()).describe('Eksik kalan veya denenmeyen noktalar'),
});
export type TaskResult = z.infer<typeof TaskResult>;

export const Review = z.object({
  verdict: z.enum(['accept', 'revise', 'escalate']),
  feedback: z.string().describe('Düzeltme isteniyorsa somut olarak ne yapılacağı'),
  criteria: z.array(z.object({ criterion: z.string(), met: z.boolean(), evidence: z.string() })),
});
export type Review = z.infer<typeof Review>;

/** Başarısız görev için yöneticinin kararı. */
export const Rescue = z.object({
  action: z.enum(['retry', 'stronger', 'split', 'escalate']),
  note: z.string().min(1).describe('retry ve stronger: ajana ne yapması gerektiği. split: bölme nedeni. escalate: kullanıcının ne yapması gerektiği'),
  tasks: z.array(PlanTask).describe('Yalnızca split seçilirse yeni görevler, yoksa boş'),
});
export type Rescue = z.infer<typeof Rescue>;

const taskId = z.string().describe('Düzeltecek görevin kimliği, ör. "t3"');
export const QualityReview = z.object({
  findings: z.array(z.object({
    severity: Severity, file: z.string().describe('Proje köküne göre yol, yoksa boş'), line: z.number().int().nullable(),
    description: z.string().min(1).describe('Sorun ve beklenen sonuç'), taskId,
  })),
});
export const Triage = z.object({ fixes: z.array(z.object({ taskId, description: z.string().min(1).describe('Neden ve beklenen sonuç') })).min(1) });

/** Bulgular ancak bu işteki bir göreve dönebilir. */
export function ownerProblem(items: { taskId: string; severity?: Severity }[], keys: string[]) {
  const wrong = items.find((i) => (!i.severity || isBlocking({ severity: i.severity })) && !keys.includes(i.taskId));
  return wrong ? `Böyle bir görev yok: ${wrong.taskId}. Kullanılabilecekler: ${keys.join(', ')}` : null;
}

export function hasCycle(tasks: { id: string; dependsOn: string[] }[]) {
  const left = new Map(tasks.map((t) => [t.id, new Set(t.dependsOn)]));
  while (left.size) {
    const free = [...left].filter(([, d]) => ![...d].some((x) => left.has(x)));
    if (!free.length) return true;
    for (const [id] of free) left.delete(id);
  }
  return false;
}

type NewAgent = RunPlan['newAgents'][number];

/** Üstü önce gelecek biçimde sıralar. Zincir ekibe ulaşmıyorsa kalanlar `lost` olur. */
export function bossesFirst(newAgents: NewAgent[]) {
  const sorted: NewAgent[] = [];
  let lost = newAgents;
  for (;;) {
    const next = lost.filter((a) => !lost.some((b) => b.id === a.managerId));
    if (!next.length) return { sorted, lost };
    sorted.push(...next);
    lost = lost.filter((a) => !next.includes(a));
  }
}

type Member = Pick<Agent, 'id' | 'name' | 'kind' | 'managerId' | 'level'>;

function hiringProblem(newAgents: NewAgent[], managers: Agent[], roles: readonly Role[]): { problem: string } | { hired: Member[] } {
  if (newAgents.length > MAX_NEW_AGENTS) return { problem: `Bir planda en çok ${MAX_NEW_AGENTS} yeni ajan önerilebilir` };
  const { sorted, lost } = bossesFirst(newAgents);
  if (lost.length) return { problem: `Yeni ajanların yöneticileri birbirine bağlı, ekibe ulaşmıyor: ${lost.map((a) => a.id).join(', ')}` };
  const hired: Member[] = [];
  for (const a of sorted) {
    const role = roles.find((r) => r.id === a.roleId && r.kind !== 'orchestrator');
    if (!role) return { problem: `Böyle bir rol yok: ${a.roleId}` };
    const boss: Member | undefined = managers.find((m) => m.id === a.managerId) ?? hired.find((m) => m.id === a.managerId);
    if (!boss) return { problem: `Böyle bir yönetici yok: ${a.managerId}` };
    if (!canLead(boss)) return { problem: `${boss.id} altına ajan bağlanamaz: yönetici, senior veya mid değil` };
    if (role.kind === 'manager' && a.level) return { problem: `${a.id} bir yönetici, kıdem yalnızca uzmanlara verilir` };
    if (boss.kind === 'specialist' && (role.kind !== 'specialist' || !a.level || !isBelow(a.level, boss.level!))) {
      return { problem: `${a.id}, ${boss.id} altında çalışacaksa ondan düşük kıdemli bir uzman olmalı` };
    }
    hired.push({ id: a.id, name: a.id, kind: role.kind, managerId: a.managerId, level: a.level ?? null });
    if (depthOf([...managers, ...hired], a.id) > MAX_DEPTH) return { problem: `Ekip en çok ${MAX_DEPTH} katman olabilir, ${a.id} daha yukarıya bağlanmalı` };
  }
  return { hired };
}

/** Orkestratör tek tek uzmanlarla uğraşmasın: aynı alandan birden çok geliştirici bir yöneticiye bağlanır. */
function crowdProblem(newAgents: NewAgent[], team: Agent[], roles: readonly Role[]): string | null {
  const head = team.find((a) => a.kind === 'orchestrator');
  if (!head) return null;
  const areaOf = (roleId: string | null) => {
    const role = roles.find((r) => r.id === roleId);
    return role?.kind === 'specialist' && role.permission === 'developer' && role.area !== 'product' && !DISCOVERY_ROLES.includes(role.id) ? role.area : undefined;
  };
  for (const a of newAgents.filter((n) => n.managerId === head.id)) {
    const area = areaOf(a.roleId);
    const same = area && [...newAgents, ...team].filter((b) => b.managerId === head.id && areaOf(b.roleId) === area);
    if (!same || same.length < 2) continue;
    const isBoss = (roleId: string | null) => roles.some((r) => r.id === roleId && r.kind === 'manager' && r.area === area);
    const boss = [...team, ...newAgents].find((b) => isBoss(b.roleId))?.id;
    const role = roles.find((r) => isBoss(r.id))?.id ?? 'proje-y';
    return `Aynı alandan birden çok uzman doğrudan sana bağlanamaz: ${same.map((b) => b.id).join(', ')}. Yeni uzmanları ${boss ? `${boss} altına bağla` : `${role} rolünde bir yönetici ekleyip onun altına bağla`} ve işi ona ver`;
  }
  return null;
}

const LIMIT = { senior: 5, mid: 4, junior: 2 } as const;

/** Şemanın denetleyemediği kurallar. Sorun yoksa null. */
export function planProblem(plan: { tasks: PlanTask[]; newAgents?: RunPlan['newAgents'] }, allowed: Agent[], managers: Agent[], room: number, roles: readonly Role[] = builtin): string | null {
  const { tasks, newAgents = [] } = plan;
  if (tasks.length > room) return `En çok ${room} görev açılabilir`;
  const ids = new Set(tasks.map((t) => t.id));
  if (ids.size !== tasks.length) return 'Görev kimlikleri benzersiz olmalı';
  const taken = new Set([...allowed, ...managers].map((a) => a.id));
  if (new Set(newAgents.map((a) => a.id)).size !== newAgents.length || newAgents.some((a) => taken.has(a.id))) return 'Yeni ajan kimlikleri benzersiz olmalı';
  const hiring = hiringProblem(newAgents, managers, roles);
  if ('problem' in hiring) return hiring.problem;
  const crowd = crowdProblem(newAgents, [...new Map([...managers, ...allowed].map((a) => [a.id, a])).values()], roles);
  if (crowd) return crowd;
  const { hired } = hiring;
  const team: Member[] = [...allowed, ...managers.filter((m) => !allowed.some((a) => a.id === m.id)), ...hired];
  // Altına yeni uzman bağlanan yönetici de artık görev alabilir.
  const works = (a: Member): boolean => allowed.some((x) => x.id === a.id) || (a.kind === 'specialist' ? hired.includes(a) : hired.some((h) => h.managerId === a.id && works(h)));
  const agents = new Set(team.filter((a) => a.kind !== 'orchestrator' && works(a)).map((a) => a.id));
  for (const t of tasks) {
    if (hired.some((h) => h.id === t.agentId) && !agents.has(t.agentId)) return `${t.agentId} yöneticisinin altında uzman yok, önce ona uzman ekle`;
    if (!agents.has(t.agentId)) return `Bu ajana görev verilemez: ${t.agentId}`;
    const missing = t.dependsOn.find((d) => !ids.has(d) || d === t.id);
    if (missing) return `"${t.id}" görevinin bağımlılığı geçersiz: ${missing}`;
    const level = team.find((a) => a.id === t.agentId)!.level;
    // Kıdemli ajan kendi seviyesinin modeliyle çalışır, görevdeki seviye seçimi ona uygulanmaz.
    const tier = level ? null : tierProblem(t);
    if (tier) return tier;
    if (level && t.complexity > LIMIT[level]) {
      const better = team.find((a) => agents.has(a.id) && a.level && isBelow(level, a.level));
      if (better) return `"${t.title}" ${level} için fazla zor (karmaşıklık ${t.complexity}). ${better.id} gibi daha kıdemli birine ver veya görevi böl`;
    }
  }
  // Aynı ekipten birden çok uzman gerekiyorsa işi yöneticisi böler, inceler ve birleştirir.
  for (const m of managers.length ? team.filter((a) => a.kind !== 'orchestrator' && canLead(a) && agents.has(a.id)) : []) {
    const direct = new Set(tasks.map((t) => t.agentId).filter((id) => team.some((a) => a.id === id && a.managerId === m.id)));
    if (direct.size > 1) return `${m.name} ekibinden birden çok uzman gerekiyor. Bu işleri tek görevde ${m.id} kimliğine ver, o böler`;
  }
  return hasCycle(tasks) ? 'Görev bağımlılıklarında döngü var' : null;
}

/** Sonraki sprint öncekinin bitmesini bekler, bu yüzden hiçbir görev ileriki bir sprinte bağlanamaz. */
export function sprintProblem(tasks: PlanTask[]) {
  for (const t of tasks) {
    if (!t.sprint) return `"${t.title}" görevine sprint numarası yaz`;
    const late = tasks.find((d) => t.dependsOn.includes(d.id) && (d.sprint ?? 1) > t.sprint!);
    if (late) return `"${t.title}" sprint ${t.sprint} içinde ama sprint ${late.sprint} görevine bağlı`;
  }
  return null;
}

/** Her sprintin görevlerini bir önceki sprintin bütün görevlerine bağlar. */
export function chainSprints(tasks: PlanTask[]): PlanTask[] {
  const order = [...new Set(tasks.map((t) => t.sprint ?? 1))].sort((a, b) => a - b);
  // Boş bırakılan numaralar kapanır, kullanıcı sprintleri 1, 2, 3 diye görür.
  const numbered = tasks.map((t) => ({ ...t, sprint: order.indexOf(t.sprint ?? 1) + 1 }));
  return numbered.map((t) => ({ ...t, dependsOn: [...new Set([...t.dependsOn, ...numbered.filter((p) => p.sprint === t.sprint - 1).map((p) => p.id)])] }));
}

const literal = (glob: string) => glob.replace(/\\/g, '/').replace(/^\.\//, '').split(/[*?[{]/)[0]!.toLowerCase();

/** Kapsamı belirsiz görev engellenmez, olası çakışmayı birleştirme yakalar. */
export const scopesOverlap = (a: string[], b: string[]) =>
  a.some((x) => b.some((y) => { const [p, q] = [literal(x), literal(y)]; return p.startsWith(q) || q.startsWith(p); }));

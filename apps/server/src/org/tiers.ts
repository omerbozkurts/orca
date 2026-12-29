import { type Agent, type Tier, tx } from '@orca/shared';
import type { TaskPacket } from '../db/repository.ts';

export const RANK: Tier[] = ['fast', 'balanced', 'strong', 'expert'];
const BY_COMPLEXITY: Tier[] = ['fast', 'balanced', 'balanced', 'strong', 'strong'];

/** Ajanlar karmaşıklığın gösterdiği seviyeyi en çok bir basamak oynatabilir. */
export function tierProblem(t: { title: string; complexity: number; tier?: Tier | undefined; tierReason?: string | undefined }) {
  if (!t.tier) return null;
  const expected = BY_COMPLEXITY[t.complexity - 1]!;
  const shift = Math.abs(RANK.indexOf(t.tier) - RANK.indexOf(expected));
  if (shift > 1) return `"${t.title}" için ${t.tier} seçilemez: karmaşıklık ${t.complexity} ${expected} demektir, en çok bir basamak oynatabilirsin`;
  return shift && !t.tierReason?.trim() ? `"${t.title}" için ${expected} yerine ${t.tier} seçtin, nedenini tierReason alanına yaz` : null;
}

type Choice = Pick<TaskPacket, 'tier' | 'tierReason' | 'risky' | 'userTier' | 'raised'>;

/**
 * Görevin modeli. Öncelik: kullanıcının görev seçimi, kullanıcının ajan kilidi, orkestratörün seçimi, ajanın modeli
 * (mimari bölüm 7.4). Yöneticinin modeli görevle değişmez. `map` bağlantının seviye karşılıklarıdır, eşlenmemiş seviyede
 * ajanın kendi modeli çalışır.
 */
export function taskModel(agent: Pick<Agent, 'kind' | 'model' | 'locked' | 'tier'> & Partial<Pick<Agent, 'level'>>, map: Partial<Record<Tier, string>>, choice: Choice): { tier: Tier; model: string; reason: string; mapped: boolean } {
  const mapped = Object.keys(map).length > 0;
  const own = (reason: string) => ({ tier: agent.tier, model: agent.model, reason, mapped });
  const at = (tier: Tier, reason: string) => ({ tier, model: map[tier] ?? agent.model, reason: map[tier] ? reason : tx('bu seviyenin modeli seçilmemiş', 'no model chosen for this tier'), mapped });
  if (agent.kind !== 'specialist') return own(tx('yöneticinin kendi modeli', 'the manager’s own model'));
  if (choice.userTier) return mapped ? at(choice.userTier, tx('sen seçtin', 'you chose it')) : own(tx('bu aracın seviye eşlemesi yok', 'this tool has no tier mapping'));
  if (agent.locked.includes('model')) return own(tx('modeli sen kilitledin', 'you locked the model'));
  if (!mapped) return own(tx('ajanın modeli', 'the agent’s model'));
  if (choice.raised) return at(choice.raised, tx('önceki deneme başarısız oldu', 'the previous attempt failed'));
  const base = agent.level ? agent.tier : choice.tier ?? agent.tier;
  if (choice.risky && RANK.indexOf(base) < RANK.indexOf('strong')) return at('strong', tx('riskli iş', 'risky work'));
  if (agent.level) return own(tx('kıdeminin modeli', 'the model for its seniority'));
  return choice.tier ? at(choice.tier, choice.tierReason?.trim() || tx('işin zorluğuna göre', 'based on difficulty')) : own(tx('rolün varsayılanı', 'the role’s default'));
}

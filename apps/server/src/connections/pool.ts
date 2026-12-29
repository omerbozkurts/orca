import { isSubscription, tierModels, type Agent, type Connection, type ModelOption, type Tier } from '@orca/shared';
import { RANK } from '../org/tiers.ts';

/** O an iş yapabilen bir bağlantı ve seviyelere uyan modelleri. */
export interface Supply { connection: Connection; models: ModelOption[]; tiers: Partial<Record<Tier, string>>; paid: boolean;
  /** Bu bağlantının ajanı web'de arama yapabilir. */
  web?: boolean }
export interface Offer { connection: Connection; model: string; paid: boolean; distance: number; weaker: boolean }

const KEEP = 10 * 60_000;
const RETRY = 60_000;
/** Yüzlerce model sunan katalogda addan seçim yapılmaz, kullanıcının eşlemesi beklenir. */
const MAX_GUESS = 60;

const NOT_CHAT = /embed|whisper|tts|image|imagen|dall-?e|audio|realtime|moderation|rerank|transcri|sora|veo|video|guard|ocr|babbage|davinci/i;
const FAST = /(^|[^a-z])(mini|nano|haiku|flash|lite|luna|small|tiny|fast|instant)([^a-z]|$)/i;
const STRONG = /(^|[^a-z])(opus|pro|max|large|sol|heavy)([^a-z]|$)/i;
const EXPERT = /(^|[^a-z])(fable|ultra)([^a-z]|$)/i;

function guessTier({ id, name }: ModelOption): Tier {
  const text = `${id} ${name}`;
  if (FAST.test(text)) return 'fast';
  if (EXPERT.test(text)) return 'expert';
  if (STRONG.test(text)) return 'strong';
  const size = Number(/(\d+)b\b/i.exec(id)?.[1] ?? NaN);
  return size <= 14 ? 'fast' : size >= 100 ? 'strong' : 'balanced';
}
const version = (id: string) => Number(/\d+(\.\d+)?/.exec(id)?.[0] ?? 0);

/** Eşleme yapılmamış bağlantıda seviyeler model adından çıkarılır, aynı seviyede yeni sürüm öne geçer. */
export function guessTiers(models: ModelOption[]): Partial<Record<Tier, string>> {
  const chat = models.filter((m) => !NOT_CHAT.test(m.id));
  if (chat.length > MAX_GUESS) return {};
  const tiers: Partial<Record<Tier, string>> = {};
  for (const m of chat) {
    const tier = guessTier(m);
    if (!tiers[tier] || version(m.id) > version(tiers[tier])) tiers[tier] = m.id;
  }
  return tiers;
}

/** İstenen seviyeye en yakın modeller. `within`, kabul edilen en büyük seviye farkıdır. */
export function offers(supplies: Supply[], tier: Tier, within: number): Offer[] {
  const want = RANK.indexOf(tier);
  const gap = (t: Tier) => Math.abs(RANK.indexOf(t) - want);
  return supplies.flatMap(({ connection, tiers, paid }) => {
    // En pahalı seviye ancak ajan zaten o seviyedeyse seçilir. Eşit uzaklıkta güçlü olan alınır.
    const best = RANK.filter((t) => tiers[t] && gap(t) <= within && (t !== 'expert' || tier === 'expert')).sort((a, b) => gap(a) - gap(b) || RANK.indexOf(b) - RANK.indexOf(a))[0];
    return best ? [{ connection, model: tiers[best]!, paid, distance: gap(best), weaker: RANK.indexOf(best) < want }] : [];
  });
}

/** Göreve uygun modeller. Araştırma yapan role, varsa web'de arama yapabilen bağlantılar kalır. */
export function fitting(need: Pick<Need, 'tier' | 'web'>, supplies: Supply[]): Offer[] {
  const web = need.web ? offers(supplies.filter((s) => s.web), need.tier, 1) : [];
  return web.length ? web : offers(supplies, need.tier, 1);
}

export interface Need { id: string; tier: Tier; reviewer: boolean; web: boolean; connectionId?: string | undefined }
export interface Choice { connectionId: string; model: string }

/**
 * Yeni ajanlara bağlantı ve model seçer. Orkestratörün seçimi önceliklidir, kalanlar en az kullanılan bağlantıya gider.
 * İnceleyici mümkünse kodu yazanlardan farklı bir bağlantıda çalışır. Ücretli bağlantı, ekip onu zaten
 * kullanmıyorsa kendiliğinden seçilmez.
 */
export function assign(needs: Need[], supplies: Supply[], team: Pick<Agent, 'connectionId' | 'kind' | 'permission'>[]): Map<string, Choice> {
  const uses = team.map((a) => ({ id: a.connectionId, writes: a.kind === 'specialist' && a.permission === 'developer' }));
  const chosen = new Map<string, Choice>();
  for (const need of [...needs].sort((a, b) => Number(a.reviewer) - Number(b.reviewer))) {
    const all = fitting(need, supplies);
    const open = all.filter((o) => !o.paid || team.some((a) => a.connectionId === o.connection.id));
    const count = (o: Offer) => uses.filter((u) => u.id === o.connection.id).length;
    const wrote = (o: Offer) => Number(need.reviewer && uses.some((u) => u.writes && u.id === o.connection.id));
    const best = all.find((o) => o.connection.id === need.connectionId)
      ?? open.sort((a, b) => Number(a.weaker) - Number(b.weaker) || a.distance - b.distance || wrote(a) - wrote(b) || count(a) - count(b))[0];
    if (!best) continue;
    chosen.set(need.id, { connectionId: best.connection.id, model: best.model });
    uses.push({ id: best.connection.id, writes: !need.reviewer });
  }
  return chosen;
}

/** Hangi bağlantıların hazır olduğunu izler. Model listesi alınamayan bağlantı (oturum kapalı, anahtar geçersiz) kullanılmaz. */
export class ModelPool {
  readonly #list: (id: string) => Promise<ModelOption[]>;
  readonly #known = new Map<string, { until: number; models: Promise<ModelOption[] | null>; value: ModelOption[] | null }>();
  constructor(list: (id: string) => Promise<ModelOption[]>) {
    this.#list = list;
  }

  async load(connections: Connection[]) {
    await Promise.all(connections.map(({ id }) => {
      const old = this.#known.get(id);
      if (old && old.until > Date.now()) return old.models;
      const entry = { until: Infinity, value: old?.value ?? null, models: Promise.resolve<ModelOption[] | null>(null) };
      entry.models = this.#list(id).catch(() => null).then((models) => {
        entry.value = models;
        entry.until = Date.now() + (models ? KEEP : RETRY);
        return models;
      });
      this.#known.set(id, entry);
      return entry.models;
    }));
  }

  /** Son `load` sonucuna göre hazır olanlar. */
  ready(connections: Connection[]): Supply[] {
    return connections.flatMap((connection) => {
      const models = this.#known.get(connection.id)?.value;
      if (!models) return [];
      const own = tierModels(connection);
      const tiers = Object.keys(own).length ? own : guessTiers(models);
      return Object.keys(tiers).length ? [{ connection, models, tiers, paid: !isSubscription(connection.provider) && (connection.hasKey || connection.headerNames.length > 0) }] : [];
    });
  }
}

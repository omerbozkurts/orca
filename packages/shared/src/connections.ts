import { z } from 'zod';
import { Tier } from './domain.ts';

/** İlk ikisi bilgisayardaki CLI oturumunu, diğerleri API anahtarını kullanır. */
export const ConnectionProvider = z.enum(['claude-code', 'codex', 'anthropic', 'openai', 'gemini', 'compatible']);
export type ConnectionProvider = z.infer<typeof ConnectionProvider>;

/** Bilgisayardaki oturumu kullanan araçlar. Dolar değil, abonelik kotası harcarlar. */
export const isSubscription = (p: ConnectionProvider) => p === 'claude-code' || p === 'codex';

/** Seviyelerin Claude karşılıkları. */
export const CLAUDE_MODELS: Record<Tier, string> = {
  expert: 'claude-fable-5-2',
  strong: 'claude-opus-5-6',
  balanced: 'claude-sonnet-5-6',
  fast: 'claude-haiku-5-5',
};

/** 1 milyon token başına dolar. */
export const Price = z.strictObject({ input: z.number().nonnegative().max(10_000), output: z.number().nonnegative().max(10_000) });
export type Price = z.infer<typeof Price>;

/** Kendi adresi olan servislerin konuştuğu API biçimi. */
export const ApiFormat = z.enum(['openai', 'anthropic', 'gemini']);
export type ApiFormat = z.infer<typeof ApiFormat>;

export interface Connection {
  id: string;
  provider: ConnectionProvider;
  label: string;
  baseUrl: string | null;
  hasKey: boolean;
  builtin: boolean;
  format: ApiFormat;
  /** Boşsa biçimin olağan anahtar başlığı kullanılır. */
  keyHeader: string | null;
  /** Ek başlıkların adları. Değerleri gizlidir. */
  headerNames: string[];
  /** Kullanıcının seviyelere verdiği modeller. */
  tiers: Partial<Record<Tier, string>>;
  /** Kullanıcının girdiği model fiyatları. */
  prices: Record<string, Price>;
}

/** Bağlantının seviye karşılıkları. Boş seviyede ajanın kendi modeli kullanılır. */
export const tierModels = (c: Pick<Connection, 'provider' | 'tiers'>): Partial<Record<Tier, string>> =>
  ({ ...((c.provider === 'claude-code' || c.provider === 'anthropic') && CLAUDE_MODELS), ...c.tiers });

export interface ModelOption { id: string; name: string; note: string }

const HeaderName = z.string().trim().regex(/^[A-Za-z0-9-]{1,80}$/, 'Geçersiz başlık adı')
  .refine((n) => !/^(host|content-length|connection|transfer-encoding|cookie)$/i.test(n), 'Bu başlık ayarlanamaz');

export const CreateConnectionBody = z.strictObject({
  provider: ConnectionProvider.exclude(['claude-code', 'codex']),
  label: z.string().trim().min(1).max(60),
  baseUrl: z.url({ protocol: /^https?$/ }).optional(),
  apiKey: z.string().trim().min(1).max(4000).optional(),
  format: ApiFormat.default('openai'),
  keyHeader: HeaderName.optional(),
  headers: z.record(HeaderName, z.string().trim().min(1).max(4000)).default({}),
}).refine((c) => c.provider !== 'compatible' || c.baseUrl, { message: 'Adres gerekli', path: ['baseUrl'] })
  .refine((c) => c.provider === 'compatible' || c.apiKey, { message: 'API anahtarı gerekli', path: ['apiKey'] });
export type CreateConnectionBody = z.infer<typeof CreateConnectionBody>;
export type CreateConnectionInput = z.input<typeof CreateConnectionBody>;

const ModelId = z.string().trim().min(1).max(200);
export const UpdateConnectionBody = z.strictObject({ tiers: z.partialRecord(Tier, ModelId), prices: z.record(ModelId, Price) }).partial();
export type UpdateConnectionBody = z.infer<typeof UpdateConnectionBody>;

export const TestConnectionBody = z.strictObject({ model: z.string().trim().min(1).max(200) });
export interface ConnectionTest { ms: number; reply: boolean; tools: boolean }

export const AgentModel = z.strictObject({ connectionId: z.string(), model: z.string().trim().min(1).max(200) });
export type AgentModel = z.infer<typeof AgentModel>;

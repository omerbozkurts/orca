import { z } from 'zod';

/** Sağlayıcının kabul ettiği en küçük otomatik sıkıştırma boyutu. */
export const MIN_COMPACT_WINDOW = 100_000;

export const ContextItem = z.object({
  id: z.string(),
  kind: z.enum(['system', 'tools', 'mcp', 'skill', 'memory']),
  name: z.string(),
  tokens: z.number().int().nonnegative(),
  uses: z.number().int().nonnegative(),
  enabled: z.boolean(),
  /** Kapatılırsa ajan çalışamaz. */
  locked: z.boolean(),
});
export type ContextItem = z.infer<typeof ContextItem>;

export const AgentContext = z.object({
  windowTokens: z.number().int().positive(),
  messageTokens: z.number().int().nonnegative(),
  items: z.array(ContextItem),
  autoCompact: z.boolean(),
  compactWindow: z.number().int().min(MIN_COMPACT_WINDOW),
  autoClear: z.boolean(),
});
export type AgentContext = z.infer<typeof AgentContext>;

export const ContextPatch = z.strictObject({
  items: z.array(z.strictObject({ id: z.string(), enabled: z.boolean() })).optional(),
  autoCompact: z.boolean().optional(),
  compactWindow: z.number().int().min(MIN_COMPACT_WINDOW).optional(),
  autoClear: z.boolean().optional(),
});
export type ContextPatch = z.infer<typeof ContextPatch>;

const sum = (items: ContextItem[]) => items.reduce((n, i) => n + i.tokens, 0);

/** Konuşma dışında her istekte yeniden gönderilen kısım. */
export const fixedTokens = (c: AgentContext) => sum(c.items.filter((i) => i.enabled));
export const totalTokens = (c: AgentContext) => fixedTokens(c) + c.messageTokens;

export const unusedItems = (c: AgentContext) =>
  c.items.filter((i) => i.enabled && !i.locked && i.uses === 0);
export const unusedTokens = (c: AgentContext) => sum(unusedItems(c));

export const shouldCompact = (c: AgentContext) =>
  c.autoCompact && totalTokens(c) >= Math.min(c.compactWindow, c.windowTokens);

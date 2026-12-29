import type { AgentContext } from '@orca/shared';
import type { ApiTarget } from '../connections/http.ts';

export type AgentEvent =
  | { type: 'session'; ref: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; input: Record<string, unknown> }
  | { type: 'tool_done'; name: string; input: Record<string, unknown> }
  | { type: 'usage'; inputTokens: number; outputTokens: number; costUsd?: number }
  | { type: 'context'; items: { kind: 'system' | 'tools' | 'skill' | 'memory' | 'mcp'; name: string; tokens: number }[]; messageTokens: number; windowTokens: number }
  /** `data`, istenen şemaya göre üretilen karardır. */
  | { type: 'done'; text: string; data?: unknown };

export type Purpose = 'work' | 'plan' | 'review' | 'merge' | 'quality' | 'triage' | 'rescue';

export interface SessionRequest {
  agentId: string;
  purpose: Purpose;
  /** `read` oturumu dosya değiştiremez ve izin isteyemez. */
  access: 'read' | 'write';
  /** Web araması ve sayfa okuma araçları açılsın mı? Yalnızca keşif rollerinde. */
  web?: boolean;
  /** Doluysa sonuç bu JSON şemasına uymalıdır. */
  schema: Record<string, unknown> | undefined;
  cwd: string;
  systemPrompt: string;
  prompt: string;
  model: string;
  /** Doluysa önceki oturum sürdürülür. */
  resumeRef: string | undefined;
  context: AgentContext;
  /** API bağlantısının adresi ve anahtarı. Boşsa CLI'nin kendi oturumu kullanılır. */
  target?: ApiTarget | undefined;
  /** Bu oturumun harcayabileceği en çok dolar. Boşsa sınır yoktur. */
  budgetUsd?: number | undefined;
  signal: AbortSignal;
  authorize: (tool: string, input: Record<string, unknown>) => Promise<{ allow: boolean; reason: string }>;
}

/** Motor sağlayıcıyı bilmez. Hata fırlatılırsa oturum başarısızdır, `QuotaError` yalnızca o bağlantıyı durdurur. */
export interface AgentAdapter {
  /** `web` isteğini karşılayabiliyor mu? */
  readonly web?: boolean;
  run(request: SessionRequest): AsyncIterable<AgentEvent>;
}

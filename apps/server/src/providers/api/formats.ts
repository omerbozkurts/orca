import type { ApiFormat } from '@orca/shared';

export interface Call { id: string; name: string; input: Record<string, unknown>; /** Modelin ürettiği bozuk parametre metni. */ broken?: boolean }
export interface Result { id: string; name: string; output: string; error: boolean }
export type Message =
  | { role: 'user'; text: string }
  /** `raw`, sağlayıcının kendi mesajıdır. Düşünme imzaları kaybolmasın diye aynen geri gönderilir. */
  | { role: 'assistant'; text: string; calls: Call[]; format: ApiFormat; raw: unknown }
  | { role: 'tool'; results: Result[] };
export interface Tool { name: string; description: string; schema: Record<string, unknown> }
export interface Reply { text: string; calls: Call[]; raw: unknown; usage: { input: number; output: number } | null; cut: boolean }
interface Ask { model: string; system: string; messages: Message[]; tools: Tool[] }

interface Format {
  path(model: string): string;
  body(ask: Ask): object;
  /** Beklenen biçimde olmayan yanıt `null` döner. */
  parse(body: unknown): Reply | null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
function argumentsOf(value: unknown): Pick<Call, 'input' | 'broken'> {
  if (isObject(value)) return { input: value };
  if (typeof value !== 'string') return { input: {} };
  try {
    const parsed: unknown = JSON.parse(value || '{}');
    if (isObject(parsed)) return { input: parsed };
  } catch { /* aşağıda bildirilir */ }
  return { input: {}, broken: true };
}
/** Bazı açık modeller düşüncesini yanıtın içine yazar. */
const visible = (text: string) => text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
/** Başka biçimde kaydedilmiş mesaj (kullanıcı modeli değiştirdiyse) ortak alanlardan yeniden kurulur. */
const own = (m: Extract<Message, { role: 'assistant' }>, format: ApiFormat) => (m.format === format ? m.raw : undefined);

interface OpenAiMessage { role?: string; content?: string | null; tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[]; reasoning_content?: unknown; reasoning_details?: unknown }
const openai: Format = {
  path: () => '/chat/completions',
  body: ({ model, system, messages, tools }) => ({
    model,
    messages: [{ role: 'system', content: system }, ...messages.flatMap((m): object[] => {
      if (m.role === 'user') return [{ role: 'user', content: m.text }];
      if (m.role === 'tool') return m.results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: r.output }));
      return [own(m, 'openai') as object ?? {
        role: 'assistant', content: m.text,
        ...(m.calls.length && { tool_calls: m.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })) }),
      }];
    })],
    ...(tools.length && { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) }),
  }),
  parse(body) {
    const { choices, usage } = body as { choices?: { message?: OpenAiMessage; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    const message = choices?.[0]?.message;
    if (!message) return null;
    const calls = (message.tool_calls ?? []).map((c, i) => ({ id: c.id || `cagri_${i}`, name: c.function?.name ?? '', ...argumentsOf(c.function?.arguments) }));
    return {
      text: visible(message.content ?? ''), calls, cut: choices![0]!.finish_reason === 'length',
      raw: {
        role: 'assistant', content: message.content ?? (calls.length ? null : ''),
        ...(calls.length && {
          // Bozuk parametre geri gönderilirse bazı sunucular bütün konuşmayı reddeder.
          tool_calls: message.tool_calls!.map((c, i) => ({ type: 'function', ...c, id: calls[i]!.id, function: { ...c.function, ...(calls[i]!.broken && { arguments: '{}' }) } })),
          ...(message.reasoning_content !== undefined && { reasoning_content: message.reasoning_content }),
          ...(message.reasoning_details !== undefined && { reasoning_details: message.reasoning_details }),
        }),
      },
      usage: usage ? { input: usage.prompt_tokens ?? 0, output: usage.completion_tokens ?? 0 } : null,
    };
  },
};

interface AnthropicBlock { type: string; text?: string; id?: string; name?: string; input?: unknown }
const anthropic: Format = {
  path: () => '/messages',
  body: ({ model, system, messages, tools }) => ({
    model, max_tokens: 16_000, system,
    messages: messages.map((m) => {
      if (m.role === 'user') return { role: 'user', content: m.text };
      if (m.role === 'tool') return { role: 'user', content: m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.output, ...(r.error && { is_error: true }) })) };
      return {
        role: 'assistant', content: own(m, 'anthropic') ?? [
          ...(m.text ? [{ type: 'text', text: m.text }] : []), ...m.calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })),
        ],
      };
    }),
    ...(tools.length && { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema })) }),
  }),
  parse(body) {
    const { content, usage, stop_reason: stop } = body as {
      content?: AnthropicBlock[]; stop_reason?: string;
      usage?: { input_tokens?: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null; output_tokens?: number };
    };
    if (!Array.isArray(content)) return null;
    return {
      text: visible(content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n')), raw: content, cut: stop === 'max_tokens',
      calls: content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id!, name: b.name!, ...argumentsOf(b.input) })),
      usage: usage ? { input: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0), output: usage.output_tokens ?? 0 } : null,
    };
  },
};

const GEMINI_KEYS = new Set(['type', 'description', 'enum', 'required', 'minimum', 'maximum', 'minItems', 'maxItems', 'minLength', 'maxLength']);
/** Gemini, JSON şemasının yalnızca bir alt kümesini tanır, fazlasını hata sayar. */
function geminiSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (GEMINI_KEYS.has(key)) out[key] = value;
    else if (key === 'const') Object.assign(out, { type: typeof value, enum: [value] });
    else if (key === 'items' && isObject(value)) out.items = geminiSchema(value);
    else if (key === 'properties' && isObject(value)) out.properties = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, geminiSchema(v as Record<string, unknown>)]));
    else if ((key === 'anyOf' || key === 'oneOf') && Array.isArray(value)) out.anyOf = value.map((v) => geminiSchema(v as Record<string, unknown>));
  }
  return out;
}
interface GeminiPart { text?: string; thought?: boolean; functionCall?: { id?: string; name?: string; args?: unknown } }
const gemini: Format = {
  path: (model) => `/models/${encodeURIComponent(model)}:generateContent`,
  body: ({ system, messages, tools }) => ({
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map((m) => {
      if (m.role === 'user') return { role: 'user', parts: [{ text: m.text }] };
      // Kimliği Orca ürettiyse geri gönderilmez, sıra ve ad yeterlidir.
      if (m.role === 'tool') return { role: 'user', parts: m.results.map((r) => ({ functionResponse: { ...(!r.id.startsWith('cagri_') && { id: r.id }), name: r.name, response: r.error ? { error: r.output } : { result: r.output } } })) };
      return own(m, 'gemini') ?? {
        role: 'model', parts: [...(m.text ? [{ text: m.text }] : []), ...m.calls.map((c) => ({ functionCall: { name: c.name, args: c.input } }))],
      };
    }),
    ...(tools.length && { tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: geminiSchema(t.schema) })) }] }),
  }),
  parse(body) {
    const { candidates, usageMetadata: u } = body as {
      candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
    };
    if (!candidates?.[0]) return null;
    const parts = candidates[0].content?.parts ?? [];
    return {
      text: visible(parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('')), cut: candidates[0].finishReason === 'MAX_TOKENS',
      calls: parts.filter((p) => p.functionCall).map(({ functionCall: c }, i) => ({ id: c!.id ?? `cagri_${i}`, name: c!.name ?? '', ...argumentsOf(c!.args) })),
      raw: { role: 'model', parts: parts.length ? parts : [{ text: '(boş)' }] },
      usage: u ? { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) } : null,
    };
  },
};

export const formats: Record<ApiFormat, Format> = { openai, anthropic, gemini };

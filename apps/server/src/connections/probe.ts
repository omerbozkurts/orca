import { type ConnectionTest, tx } from '@orca/shared';
import { AppError } from '../errors.ts';
import { formatOf, rejectKeyErrors, send, type ApiTarget } from './http.ts';

const PROMPT = 'Bağlantı denemesi. "deneme" aracını kelime="tamam" ile bir kez çağır.';
const TOOL = { name: 'deneme', description: 'Bağlantıyı dener.' };
const SCHEMA = { type: 'object', properties: { kelime: { type: 'string' } }, required: ['kelime'] };

interface OpenAiReply { choices?: { message?: { content?: string | null; tool_calls?: { function?: { name?: string } }[] } }[] }
interface AnthropicReply { content?: { type: string; name?: string }[] }
interface GeminiReply { candidates?: { content?: { parts?: { text?: string; functionCall?: { name?: string } }[] } }[] }

/** Modelin yanıt verdiğini ve araç çağırabildiğini ölçer. Dosya düzenleyecek ajan için araç çağırma şarttır. */
export async function probe(target: ApiTarget, model: string): Promise<ConnectionTest> {
  const format = formatOf(target);
  const started = Date.now();
  const ask = (withTool: boolean) => {
    switch (format) {
      case 'openai':
        return send(target, '/chat/completions', {
          model, messages: [{ role: 'user', content: PROMPT }],
          ...(withTool && { tools: [{ type: 'function', function: { ...TOOL, parameters: SCHEMA } }] }),
        });
      case 'anthropic':
        return send(target, '/messages', {
          model, max_tokens: 1024, messages: [{ role: 'user', content: PROMPT }],
          ...(withTool && { tools: [{ ...TOOL, input_schema: SCHEMA }] }),
        });
      case 'gemini':
        return send(target, `/models/${encodeURIComponent(model)}:generateContent`, {
          contents: [{ role: 'user', parts: [{ text: PROMPT }] }],
          ...(withTool && { tools: [{ functionDeclarations: [{ ...TOOL, parameters: SCHEMA }] }] }),
        });
    }
  };
  let res = await ask(true);
  // Araç alanını tanımayan modeller 4xx döner, bu durumda yalın istek denenir.
  if ([400, 404, 422].includes(res.status)) res = await ask(false);
  if (res.status !== 400) rejectKeyErrors(res, format);
  const detail = res.ok ? '' : (await res.text()).replace(/\s+/g, ' ').slice(0, 200);
  if (!res.ok) throw new AppError(502, tx(`Model yanıt vermedi (${res.status}): ${detail}`, `The model did not respond (${res.status}): ${detail}`));
  const body: unknown = await res.json().catch(() => ({}));
  let reply: boolean;
  let tools: boolean;
  if (format === 'openai') {
    const message = (body as OpenAiReply).choices?.[0]?.message;
    tools = message?.tool_calls?.[0]?.function?.name === TOOL.name;
    reply = tools || !!message;
  } else if (format === 'anthropic') {
    const { content = [] } = body as AnthropicReply;
    tools = content.some((c) => c.type === 'tool_use' && c.name === TOOL.name);
    reply = content.length > 0;
  } else {
    const parts = (body as GeminiReply).candidates?.[0]?.content?.parts ?? [];
    tools = parts.some((p) => p.functionCall?.name === TOOL.name);
    reply = parts.length > 0;
  }
  if (!reply) throw new AppError(502, tx('Model beklenen biçimde yanıt vermedi. API biçimini kontrol et.', 'The model did not respond in the expected format. Check the API format.'));
  return { ms: Date.now() - started, reply, tools };
}

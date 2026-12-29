import { z } from 'zod';
import { type ApiFormat, type ConnectionProvider, type ModelOption, type SubscriptionProvider, tx } from '@orca/shared';
import { AppError } from '../errors.ts';

export type ApiProvider = Exclude<ConnectionProvider, SubscriptionProvider>;
export interface ApiTarget {
  provider: ApiProvider;
  baseUrl: string | null;
  key: string | undefined;
  format?: ApiFormat;
  keyHeader?: string | null;
  headers?: Record<string, string>;
}

const OpenAiModels = z.array(z.object({ id: z.string() }));
/** Bazı servisler listeyi `data` olmadan, doğrudan dizi olarak verir. */
const OpenAiList = z.union([z.object({ data: OpenAiModels }).transform((r) => r.data), OpenAiModels]);
const AnthropicList = z.object({ data: z.array(z.object({ id: z.string(), display_name: z.string().optional() })) });
const GeminiList = z.object({
  models: z.array(z.object({
    name: z.string(), displayName: z.string().default(''), supportedGenerationMethods: z.array(z.string()).default([]),
  })),
});

const isLoopback = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
const DEFAULT_URL: Record<ApiFormat, string> = {
  openai: 'https://api.openai.com/v1', anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};
export const formatOf = (t: ApiTarget): ApiFormat => (t.provider === 'compatible' ? t.format ?? 'openai' : t.provider);

/** Adresi ve kimlik başlıklarını tek yerde kurar. */
export async function send(target: ApiTarget, path: string, body?: object, options: { signal?: AbortSignal; timeout?: number } = {}): Promise<Response> {
  const format = formatOf(target);
  const base = target.provider === 'compatible' ? target.baseUrl! : DEFAULT_URL[format];
  const url = new URL(`${base.replace(/\/+$/, '')}${path}`);
  const extra = target.headers ?? {};
  if ((target.key || Object.keys(extra).length) && url.protocol === 'http:' && !isLoopback(url)) {
    throw new AppError(400, tx('API anahtarı şifresiz adrese gönderilmez. https kullan.', 'API keys are not sent to unencrypted addresses. Use https.'));
  }
  const keyHeader = target.keyHeader ?? { openai: 'authorization', anthropic: 'x-api-key', gemini: 'x-goog-api-key' }[format];
  const headers: Record<string, string> = {
    ...(format === 'anthropic' && { 'anthropic-version': '2023-06-01' }),
    ...(body && { 'content-type': 'application/json' }),
    ...extra,
    ...(target.key && { [keyHeader]: keyHeader.toLowerCase() === 'authorization' ? `Bearer ${target.key}` : target.key }),
  };
  const timeout = AbortSignal.timeout(options.timeout ?? (body ? 60_000 : 15_000));
  try {
    // Yönlendirme izlenirse anahtar başka bir sunucuya gidebilir.
    return await fetch(url, {
      headers, redirect: 'error', signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
  } catch {
    options.signal?.throwIfAborted();
    if (timeout.aborted) throw new AppError(502, tx('Sunucu zamanında yanıt vermedi', 'The server did not respond in time'));
    throw new AppError(502, tx('Sunucuya ulaşılamadı. Adresi ve sunucunun açık olduğunu kontrol et.', 'Could not reach the server. Check the address and that the server is running.'));
  }
}

export function rejectKeyErrors(res: Response, format: ApiFormat) {
  if (res.status === 401 || res.status === 403 || (format === 'gemini' && res.status === 400)) {
    throw new AppError(400, tx('Sağlayıcı API anahtarını kabul etmedi', 'The provider rejected the API key'));
  }
}

function parse(format: ApiFormat, body: unknown): ModelOption[] {
  if (format === 'anthropic') return AnthropicList.parse(body).data.map((m) => ({ id: m.id, name: m.display_name ?? m.id, note: '' }));
  if (format === 'gemini') {
    return GeminiList.parse(body).models.filter((m) => m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => { const id = m.name.replace(/^models\//, ''); return { id, name: m.displayName || id, note: '' }; });
  }
  return OpenAiList.parse(body).map((m) => ({ id: m.id, name: m.id, note: '' }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function listApiModels(target: ApiTarget): Promise<ModelOption[]> {
  const format = formatOf(target);
  const res = await send(target, { openai: '/models', anthropic: '/models?limit=1000', gemini: '/models?pageSize=1000' }[format]);
  rejectKeyErrors(res, format);
  // Model listesi sunmayan uyumlu sunucularda model adı elle yazılır.
  if (target.provider === 'compatible' && (res.status === 404 || res.status === 405)) return [];
  if (!res.ok) throw new AppError(502, tx(`Sağlayıcı ${res.status} hatası verdi`, `The provider returned error ${res.status}`));
  try {
    return parse(format, await res.json());
  } catch {
    throw new AppError(502, tx('Bu adres beklenen model listesini vermiyor. Adres genellikle /v1 ile biter.', 'This address does not return the expected model list. The address usually ends with /v1.'));
  }
}

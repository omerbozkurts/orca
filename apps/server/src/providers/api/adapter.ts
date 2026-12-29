import { setTimeout as sleep } from 'node:timers/promises';
import { tx } from '@orca/shared';
import { formatOf, send, type ApiTarget } from '../../connections/http.ts';
import { AppError } from '../../errors.ts';
import { QuotaError, quotaText } from '../quota.ts';
import type { AgentAdapter, AgentEvent, SessionRequest } from '../types.ts';
import { Conversations } from './conversations.ts';
import { formats, type Message, type Reply, type Result, type Tool } from './formats.ts';
import { execute, projectRules, READ_TOOLS, ToolError, WRITE_TOOLS } from './tools.ts';

const MAX_STEPS = 80;
/** Bundan uzun beklemeyi kullanıcıya bırakır. */
const MAX_WAIT = 60_000;
const WINDOW = 200_000;
/** Sıkıştırmada çıktısı korunan son araç turları. */
const KEEP = 4;
const DECIDE = 'StructuredOutput';
const REMOVED = '[eski çıktı yer açmak için kaldırıldı, gerekirse yeniden oku]';

const estimate = (text: string) => Math.ceil(text.length / 4);

function trim(messages: Message[]) {
  const recent = new Set(messages.filter((m) => m.role === 'tool').slice(-KEEP));
  let removed = false;
  for (const m of messages) {
    if (m.role !== 'tool' || recent.has(m)) continue;
    for (const r of m.results) if (r.output.length > 200) { r.output = REMOVED; removed = true; }
  }
  return removed;
}

const waitOf = (res: Response, body: string) => {
  const header = res.headers.get('retry-after');
  const seconds = header && (Number(header) || (Date.parse(header) - Date.now()) / 1000);
  return (seconds || Number(/"retryDelay":\s*"([\d.]+)s"/.exec(body)?.[1])) * 1000;
};

class TooLong extends AppError {}

/** Tek model çağrısı. Kısa süreli sınırda bekler, kalıcı sınırda `QuotaError` verir. */
async function ask(target: ApiTarget, body: object, path: string, signal: AbortSignal, delays: number[]): Promise<unknown> {
  for (let i = 0; ; i++) {
    const res = await send(target, path, body, { signal, timeout: 290_000 });
    if (res.ok) return res.json().catch(() => ({}));
    const raw = await res.text().catch(() => '');
    const text = (target.key ? raw.replaceAll(target.key, '***') : raw).replace(/\s+/g, ' ');
    const detail = (/"message":\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1] ?? text).slice(0, 300);
    if (res.status === 402 || /insufficient_quota|insufficient[ _]balance|credit balance|billing_error/i.test(text)) throw new QuotaError('bakiyesi yetersiz');
    if (res.status === 429) {
      const wait = waitOf(res, raw);
      if (i >= delays.length || wait > MAX_WAIT) throw new QuotaError(quotaText(wait ? (Date.now() + wait) / 1000 : null));
      await sleep(wait || delays[i]!, undefined, { signal });
      continue;
    }
    if (res.status === 401 || res.status === 403 || /api key not valid/i.test(text)) throw new AppError(409, tx('Sağlayıcı API anahtarını kabul etmedi', 'The provider rejected the API key'));
    if (res.status === 408 || res.status >= 500) throw new AppError(502, tx(`Sağlayıcı ${res.status} hatası verdi: ${detail}`, `The provider returned error ${res.status}: ${detail}`));
    if (res.status === 413 || /context.{0,20}(length|window|size)|too long|maximum.{0,30}tokens|token count.{0,30}exceeds/i.test(text)) throw new TooLong(409, tx(`Konuşma modelin bağlamına sığmadı: ${detail}`, `The conversation did not fit the model context: ${detail}`));
    throw new AppError(409, tx(`Model isteği kabul etmedi (${res.status}): ${detail}`, `The model rejected the request (${res.status}): ${detail}`));
  }
}

export interface ApiAdapterOptions { directory: string; /** 429 sonrası bekleme süreleri. */ delays?: number[] }

/** Kendi aracı olmayan modeller için Orca'nın ajan döngüsü (mimari bölüm 7.2). */
export function apiAdapter({ directory, delays = [5000, 15_000, 30_000] }: ApiAdapterOptions): AgentAdapter {
  const conversations = new Conversations(directory);
  return {
    async *run(req: SessionRequest): AsyncGenerator<AgentEvent> {
      const { target, signal, cwd } = req;
      if (!target) throw new AppError(409, tx('Bağlantının adresi yok', 'The connection has no address'));
      const name = formatOf(target);
      const format = formats[name];
      const rules = await projectRules(cwd, req.context.items.filter((i) => i.kind === 'memory' && !i.enabled).map((i) => i.name));
      const tools: Tool[] = [
        ...READ_TOOLS, ...(req.access === 'write' ? WRITE_TOOLS : []),
        ...(req.schema ? [{ name: DECIDE, description: 'Kararını bildirir ve oturumu bitirir. Yalnızca bir kez, en sonda çağır.', schema: req.schema }] : []),
      ];
      const system = [
        req.systemPrompt,
        ...(req.schema ? [`İşin bitince sonucu yalnızca ${DECIDE} aracıyla ver, düz metin olarak yazma.`] : []),
        ...rules.map((r) => `# ${r.name}\n${r.text}`),
      ].join('\n\n');

      const { ref, messages } = await conversations.load(req.resumeRef);
      messages.push({ role: 'user', text: req.prompt });
      await conversations.save(ref, messages);
      yield { type: 'session', ref };

      const limit = req.context.autoCompact ? Math.min(req.context.compactWindow, WINDOW) : Infinity;
      let size = 0;
      let reminded = 0;
      const call = async (): Promise<Reply> => {
        const reply = format.parse(await ask(target, format.body({ model: req.model, system, messages, tools }), format.path(req.model), signal, delays));
        if (!reply) throw new AppError(502, tx('Model beklenen biçimde yanıt vermedi', 'The model did not respond in the expected format'));
        return reply;
      };
      for (let step = 0; step < MAX_STEPS; step++) {
        signal.throwIfAborted();
        if (size > limit) trim(messages);
        const reply = await call().catch((error: unknown) => {
          if (error instanceof TooLong && trim(messages)) return call();
          throw error;
        });
        messages.push({ role: 'assistant', text: reply.text, calls: reply.calls, format: name, raw: reply.raw });
        await conversations.save(ref, messages);
        const usage = reply.usage ?? { input: estimate(system + JSON.stringify(messages.slice(0, -1))), output: estimate(JSON.stringify(reply.raw)) };
        size = usage.input + usage.output;
        yield { type: 'usage', inputTokens: usage.input, outputTokens: usage.output };
        if (reply.text && (reply.calls.length || !req.schema)) yield { type: 'text', text: reply.text };

        const results: Result[] = [];
        let decision: Record<string, unknown> | undefined;
        for (const c of reply.calls) {
          signal.throwIfAborted();
          const add = (output: string, error = false) => results.push({ id: c.id, name: c.name, output, error });
          if (c.broken) { add(reply.cut ? 'Yanıtın yarıda kesildi. İşi daha küçük parçalara böl.' : 'Parametreler geçerli JSON değil.', true); continue; }
          if (c.name === DECIDE && req.schema) { decision = c.input; add('Alındı.'); continue; }
          if (!tools.some((t) => t.name === c.name)) { add(`${c.name} diye bir araç yok.`, true); continue; }
          yield { type: 'tool', name: c.name, input: c.input };
          const { allow, reason } = await req.authorize(c.name, c.input);
          signal.throwIfAborted();
          if (!allow) { add(reason || 'Bu işlem onaylanmadı.', true); continue; }
          try {
            add(await execute(cwd, c.name, c.input, signal));
          } catch (error) {
            signal.throwIfAborted();
            add(error instanceof ToolError ? error.message : `İşlem yapılamadı: ${(error as NodeJS.ErrnoException).code ?? 'hata'}`, true);
            continue;
          }
          yield { type: 'tool_done', name: c.name, input: c.input };
        }
        if (results.length) {
          messages.push({ role: 'tool', results });
          await conversations.save(ref, messages);
        }
        if (!decision && reply.calls.length) continue;
        if (!decision && (reply.cut || (req.schema && reminded++ < 2) || (!reply.text && reminded++ < 2))) {
          messages.push({ role: 'user', text: reply.cut ? 'Yanıtın yarıda kesildi, kaldığın yerden sürdür.' : req.schema ? `Kararını ${DECIDE} aracını çağırarak ver.` : 'Yanıtın boş. İşi sürdür veya ne yaptığını özetle.' });
          continue;
        }
        const items = [
          { kind: 'system' as const, name: 'Sistem talimatı', tokens: estimate(req.systemPrompt) },
          { kind: 'tools' as const, name: 'Temel araçlar', tokens: estimate(JSON.stringify(tools)) },
          ...rules.map((r) => ({ kind: 'memory' as const, name: r.name, tokens: estimate(r.text) })),
        ];
        yield { type: 'context', items, messageTokens: Math.max(0, size - items.reduce((n, i) => n + i.tokens, 0)), windowTokens: WINDOW };
        yield { type: 'done', text: reply.text, ...(decision && { data: decision }) };
        return;
      }
      throw new AppError(409, tx(`Ajan ${MAX_STEPS} adımda bitiremedi`, `The agent could not finish in ${MAX_STEPS} steps`));
    },
  };
}

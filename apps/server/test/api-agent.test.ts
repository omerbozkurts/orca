import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiFormat } from '@orca/shared';
import { gitInit } from '../src/git/git.ts';
import { apiAdapter } from '../src/providers/api/adapter.ts';
import { QuotaError } from '../src/providers/quota.ts';
import type { AgentEvent, SessionRequest } from '../src/providers/types.ts';
import { tempDir } from './helpers.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- üç ayrı biçimin gövdesi
type Body = Record<string, any>;
type Step = { text?: string; calls?: [string, object][]; status?: number; error?: string; headers?: Record<string, string> };
const KEY = 'gizli-anahtar-1234';
let server: Server;
let dir: ReturnType<typeof tempDir>;
let cwd: string;
let steps: Step[];
let bodies: Body[];
let headers: IncomingHttpHeaders[];
let asked: string[];

/** Aynı senaryoyu üç API biçiminde yanıtlar. */
const wire: Record<ApiFormat, (s: Step, n: number) => object> = {
  openai: (s, n) => ({
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: s.text ?? null, ...(s.calls && { tool_calls: s.calls.map(([name, input], i) => ({ id: `c${n}${i}`, type: 'function', function: { name, arguments: JSON.stringify(input) } })) }) } }],
    usage: { prompt_tokens: 100, completion_tokens: 7 },
  }),
  anthropic: (s, n) => ({
    content: [{ type: 'thinking', thinking: 'hım', signature: 'imza' }, ...(s.text ? [{ type: 'text', text: s.text }] : []), ...(s.calls ?? []).map(([name, input], i) => ({ type: 'tool_use', id: `c${n}${i}`, name, input }))],
    stop_reason: 'end_turn', usage: { input_tokens: 60, cache_read_input_tokens: 40, output_tokens: 7 },
  }),
  gemini: (s) => ({
    candidates: [{ content: { role: 'model', parts: [...(s.text ? [{ text: s.text }] : []), ...(s.calls ?? []).map(([name, args]) => ({ functionCall: { name, args }, thoughtSignature: 'imza' }))] } }],
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 5, thoughtsTokenCount: 2 },
  }),
};

beforeEach(async () => {
  dir = tempDir();
  cwd = join(dir.path, '..', 'Proje ğü');
  mkdirSync(join(cwd, 'src'), { recursive: true });
  writeFileSync(join(cwd, 'src', 'a.txt'), 'bir\r\niki\r\n');
  writeFileSync(join(cwd, '.env'), 'SIR=1\n');
  writeFileSync(join(cwd, 'CLAUDE.md'), 'Kural: kısa yaz\n');
  await gitInit(cwd);
  steps = []; bodies = []; headers = []; asked = [];
  server = createServer((req, res: ServerResponse) => {
    let text = '';
    req.on('data', (d: Buffer) => { text += d.toString('utf8'); });
    req.on('end', () => {
      const format: ApiFormat = req.url!.includes('generateContent') ? 'gemini' : req.url!.endsWith('/messages') ? 'anthropic' : 'openai';
      bodies.push(JSON.parse(text) as Body);
      headers.push(req.headers);
      const step = steps.shift() ?? { text: 'bitti' };
      res.writeHead(step.status ?? 200, { 'content-type': 'application/json', ...step.headers });
      res.end(JSON.stringify(step.status ? { error: { message: step.error } } : wire[format](step, bodies.length)));
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
});
afterEach(async () => {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  dir.remove();
});

const schema = { type: 'object', properties: { status: { type: 'string', const: 'ok' }, note: { anyOf: [{ type: 'string' }, { type: 'null' }] } }, required: ['status'], additionalProperties: false };
async function run(extra: Partial<SessionRequest> = {}, format: ApiFormat = 'openai') {
  const events: AgentEvent[] = [];
  const request: SessionRequest = {
    agentId: 'a', purpose: 'work', access: 'write', schema: undefined, cwd, systemPrompt: 'Sen bir ajansın', prompt: 'işi yap', model: 'model-x', resumeRef: undefined,
    context: { items: [], autoCompact: true, compactWindow: 150_000 } as unknown as SessionRequest['context'],
    target: { provider: 'compatible', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, key: KEY, format },
    signal: new AbortController().signal,
    authorize: (tool, input) => { asked.push(tool); return Promise.resolve({ allow: !JSON.stringify(input).includes('yasak'), reason: 'izin yok' }); },
    ...extra,
  };
  for await (const e of apiAdapter({ directory: join(dir.path, '..', 'sohbetler'), delays: [5, 5] }).run(request)) events.push(e);
  return events;
}
const done = (events: AgentEvent[]) => events.find((e) => e.type === 'done')!;

describe.each(['openai', 'anthropic', 'gemini'] as ApiFormat[])('ajan döngüsü: %s', (format) => {
  it('okur, düzenler, reddi modele bildirir ve kararı verir', async () => {
    steps = [
      { text: 'bakıyorum', calls: [['Read', { file_path: 'src/a.txt' }], ['Bash', { command: 'yasak' }]] },
      { calls: [['Edit', { file_path: 'src/a.txt', old_string: 'bir\niki', new_string: 'üç\niki' }]] },
      { calls: [['StructuredOutput', { status: 'ok' }]] },
    ];
    const events = await run({ schema }, format);
    expect(readFileSync(join(cwd, 'src', 'a.txt'), 'utf8')).toBe('üç\r\niki\r\n');
    expect(done(events)).toMatchObject({ data: { status: 'ok' } });
    expect(asked).toEqual(['Read', 'Bash', 'Edit']);
    expect(events.filter((e) => e.type === 'tool_done').map((e) => e.name)).toEqual(['Read', 'Edit']);
    expect(events.filter((e) => e.type === 'usage')).toEqual(Array(3).fill({ type: 'usage', inputTokens: 100, outputTokens: 7 }));
    const second = JSON.stringify(bodies[1]);
    for (const part of ['bir\\\\r\\\\niki|bir\\r\\niki', 'izin yok', 'kısa yaz']) expect(part.split('|').some((p) => second.includes(p))).toBe(true);
    // Sağlayıcının düşünme imzası aynen geri gider.
    if (format !== 'openai') expect(second).toContain('imza');
    if (format === 'gemini') expect(second).not.toMatch(/additionalProperties|"const"/);
    const auth = { openai: 'authorization', anthropic: 'x-api-key', gemini: 'x-goog-api-key' }[format];
    expect(headers[0]![auth]).toContain(KEY);
  });

  it('kesilen konuşmayı sürdürür, yanıtsız çağrıyı kapatır', async () => {
    const abort = new AbortController();
    steps = [{ calls: [['Read', { file_path: 'src/a.txt' }]] }];
    const authorize = () => { abort.abort(new Error('durdu')); return Promise.resolve({ allow: true, reason: '' }); };
    await expect(run({ signal: abort.signal, authorize }, format)).rejects.toThrow('durdu');
    const ref = readdirSync(join(dir.path, '..', 'sohbetler'))[0]!.replace('.json', '');
    await run({ resumeRef: ref, prompt: 'sürdür' }, format);
    const last = JSON.stringify(bodies.at(-1));
    expect(last).toContain('Oturum kesildi');
    expect(last).toContain('işi yap');
    expect(last).toContain('sürdür');
  });
});

it('biçim değişince eski mesajlar yeni biçimde kurulur', async () => {
  steps = [{ calls: [['Read', { file_path: 'src/a.txt' }]] }];
  const first = await run();
  const ref = (first[0] as { ref: string }).ref;
  await run({ resumeRef: ref }, 'anthropic');
  expect(bodies.at(-1)!.messages[1].content).toMatchObject([{ type: 'tool_use', name: 'Read' }]);
});

it('gizli dosyalar aramada görünmez, okuma oturumunda yazma aracı yoktur', async () => {
  steps = [{ calls: [['Glob', { pattern: '**/*' }], ['Grep', { pattern: 'SIR|iki' }], ['Write', { file_path: 'x', content: 'x' }], ['Bash', { command: 'echo $ORCA_TEST_TOKEN-merhaba' }]] }];
  process.env.ORCA_TEST_TOKEN = 'sızdı';
  await run({ access: 'read' });
  delete process.env.ORCA_TEST_TOKEN;
  const results = bodies[1]!.messages.slice(-4).map((m: Body) => m.content as string);
  expect(results[0]).toContain('src/a.txt');
  expect(results[0]).not.toContain('.env');
  expect(results[1]).toContain('src/a.txt:2:iki');
  expect(results[1]).not.toContain('SIR');
  expect(results[2]).toContain('diye bir araç yok');
  expect(results[3]).toContain('-merhaba');
  expect(results[3]).not.toContain('sızdı');
});

it('kararı düz metinle veren modele hatırlatır', async () => {
  steps = [{ text: 'bence tamam' }, { calls: [['StructuredOutput', { status: 'ok' }]] }];
  expect(done(await run({ schema }))).toMatchObject({ data: { status: 'ok' } });
  expect(JSON.stringify(bodies[1])).toContain('StructuredOutput aracını çağırarak');
});

it('kısa sınırda bekler, uzun sınırı ve bitmiş bakiyeyi kota sayar, anahtarı gizler', async () => {
  steps = [{ status: 429, error: 'yavaş' }, { text: 'oldu' }];
  expect(done(await run())).toMatchObject({ text: 'oldu' });
  steps = [{ status: 429, error: 'günlük sınır', headers: { 'retry-after': '3600' } }];
  await expect(run()).rejects.toThrow(QuotaError);
  steps = [{ status: 402, error: 'Insufficient Balance' }];
  await expect(run()).rejects.toThrow('bakiyesi yetersiz');
  steps = [{ status: 401, error: `Incorrect API key ${KEY}` }];
  await expect(run()).rejects.toThrow('anahtarını kabul etmedi');
  steps = [{ status: 400, error: `bozuk istek ${KEY}` }];
  await expect(run()).rejects.toThrow('bozuk istek ***');
});

it('bağlama sığmayan konuşmada eski çıktıları bırakıp yeniden dener', async () => {
  writeFileSync(join(cwd, 'src', 'b.txt'), `${'uzun satır '.repeat(100)}\n`);
  steps = [...Array.from({ length: 6 }, () => ({ calls: [['Read', { file_path: 'src/b.txt' }]] as [string, object][] })), { status: 400, error: "This model's maximum context length is 8192 tokens" }, { text: 'sığdı' }];
  expect(done(await run())).toMatchObject({ text: 'sığdı' });
  expect(JSON.stringify(bodies.at(-1))).toContain('eski çıktı yer açmak için kaldırıldı');
  expect(JSON.stringify(bodies.at(-1)).length).toBeLessThan(JSON.stringify(bodies.at(-2)).length);
});

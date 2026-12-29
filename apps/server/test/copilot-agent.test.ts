import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { CopilotClient, RuntimeConnection } from '@microsoft/copilot-sdk';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { copilotAdapter, toolsOf, withoutSecrets } from '../src/providers/copilot/adapter.ts';
import type { CopilotRuntime } from '../src/providers/copilot/client.ts';
import { QuotaError } from '../src/providers/quota.ts';
import type { AgentEvent, SessionRequest } from '../src/providers/types.ts';
import { judge } from '../src/security/policy.ts';
import { tempDir } from './helpers.ts';

// Copilot'un kendisi çalışır, yalnızca model sahtedir. Böylece izin yolunun gerçekten tuttuğu sınanır.
interface Message { role: string; content: string }
type Reply = { status: number; code: string } | string | [string, object][];
let dir: ReturnType<typeof tempDir>;
let cwd: string;
let server: Server;
let runtime: CopilotRuntime;
let replies: Reply[];
let requests: { messages: Message[]; tools?: { function: { name: string } }[]; response_format?: unknown }[];
const shell = process.platform === 'win32' ? 'powershell' : 'bash';

beforeEach(async () => {
  dir = tempDir();
  cwd = join(dir.path, '..', 'Proje ğü');
  mkdirSync(cwd);
  replies = [];
  requests = [];
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      const request = JSON.parse(body) as (typeof requests)[number] & { stream?: boolean };
      requests.push(request);
      const reply = replies.shift() ?? 'bitti';
      if (typeof reply === 'object' && 'status' in reply) {
        res.writeHead(reply.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: reply.code, code: reply.code } }));
        return;
      }
      const message = typeof reply === 'string' ? { role: 'assistant', content: reply } : {
        role: 'assistant', content: null,
        tool_calls: reply.map(([name, args], index) => ({ index, id: `c${requests.length}-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })),
      };
      const base = { id: 'x', created: 1, model: 'sahte' };
      const end = { finish_reason: typeof reply === 'string' ? 'stop' : 'tool_calls' };
      const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
      if (!request.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message, ...end }], usage }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const chunk of [{ choices: [{ index: 0, delta: message, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, ...end }], usage }]) res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', ...chunk })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((ready) => { server.listen(0, '127.0.0.1', ready); });
  const home = join(dir.path, '..', 'copilot');
  runtime = {
    home,
    open: (at) => new CopilotClient({
      mode: 'empty', github: { useLoggedInUser: false }, observability: { logLevel: 'error' },
      runtime: RuntimeConnection.forSpawnedStdio({ baseDirectory: home, workingDirectory: at }),
    }),
    local: {
      github: { capi: { enabled: false } },
      inference: { providers: [{ name: 'yerel', type: 'openai', wireApi: 'completions', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, apiKey: 'x' }], models: [{ provider: 'yerel', id: 'sahte', name: 'Sahte' }] },
    },
  };
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
  dir.remove();
});

async function run(extra: Partial<SessionRequest> = {}) {
  const events: AgentEvent[] = [];
  const asked: [string, object][] = [];
  const access = extra.access ?? 'write';
  const request: SessionRequest = {
    agentId: 'a', purpose: 'work', access, cwd, systemPrompt: 'Talimat', prompt: 'yap', model: 'yerel/sahte', schema: undefined, resumeRef: undefined,
    context: { items: [], autoCompact: true, compactWindow: 150_000 } as unknown as SessionRequest['context'],
    signal: new AbortController().signal,
    authorize: (tool, input) => {
      asked.push([tool, input]);
      const verdict = judge(cwd, tool, input, access);
      return Promise.resolve({ allow: verdict.action === 'allow', reason: verdict.action === 'deny' ? verdict.reason : 'Kullanıcı reddetti' });
    },
    ...extra,
  };
  for await (const e of copilotAdapter(runtime).run(request)) events.push(e);
  return { events, asked };
}
const results = () => requests.at(-1)!.messages.filter((m) => m.role === 'tool').map((m) => JSON.stringify(m.content));

it('her araç çağrısı Orca izninden geçer, proje dışına çıkılamaz', async () => {
  writeFileSync(join(cwd, '..', 'disarida.txt'), 'GIZLI-VERI');
  writeFileSync(join(cwd, 'icerde.txt'), 'ICERIK');
  writeFileSync(join(cwd, 'AGENTS.md'), 'PROJE KURALI');
  writeFileSync(join(cwd, '.env'), 'SIFRE=GIZLI-VERI');
  const outside = join(cwd, '..', 'disarida.txt');
  replies = [
    [['create', { path: join(cwd, 'yeni.txt'), file_text: 'merhaba' }], ['view', { path: join(cwd, 'icerde.txt') }]],
    [
      ['view', { path: outside }], ['view', { path: join(cwd, '.env') }], ['grep', { pattern: 'GIZLI', output_mode: 'content' }], ['grep', { pattern: 'GIZLI', glob: '.env', output_mode: 'content' }], ['grep', { pattern: 'GIZLI', paths: '.env', output_mode: 'content' }], ['create', { path: join(cwd, '..', 'kacak.txt'), file_text: 'x' }], [shell, { command: 'node -e 1 > kacak.txt', description: 'x' }],
      ['glob', { pattern: '../*' }], ['glob', { pattern: '{..,.}/*' }], ['glob', { pattern: '*', path: '..' }], ['grep', { pattern: 'GIZLI', paths: ['.', '..'], output_mode: 'content' }],
      ['grep', { pattern: 'GIZLI', paths: '. ..', output_mode: 'content' }], ['grep', { pattern: 'GIZLI', paths: '.,..', output_mode: 'content' }],
    ],
  ];
  const { events, asked } = await run();
  expect(readFileSync(join(cwd, 'yeni.txt'), 'utf8')).toBe('merhaba');
  expect(existsSync(join(cwd, '..', 'kacak.txt')) || existsSync(join(cwd, 'kacak.txt'))).toBe(false);
  expect(asked.map(([tool]) => tool)).toEqual(expect.arrayContaining(['Write', 'Read', 'Bash', 'Glob', 'Grep']));
  const [created, viewed, ...blocked] = results();
  expect(created).not.toContain('rejected');
  expect(viewed).toContain('ICERIK');
  expect(blocked).toHaveLength(13);
  for (const text of blocked) expect(text).not.toMatch(/GIZLI-VERI|disarida/);
  // Reddedilen çağrı tamamlanmış görünmez.
  const done = events.filter((e) => e.type === 'tool_done').map((e) => e.name);
  expect(done.filter((name) => name === 'Read' || name === 'Write').sort()).toEqual(['Read', 'Write']);
  expect(done).not.toContain('Bash');
  expect(JSON.stringify(requests[0]!.messages)).toMatch(/Talimat[\s\S]*PROJE KURALI/);
  expect(events.find((e) => e.type === 'usage')).toEqual({ type: 'usage', inputTokens: 100, outputTokens: 10 });
  expect(events.at(-1)).toEqual({ type: 'done', text: 'bitti' });
}, 60_000);

it('salt okunur turda yazma araçları modele hiç verilmez', async () => {
  await run({ access: 'read' });
  const tools = requests[0]!.tools!.map((t) => t.function.name);
  expect(tools).toEqual(expect.arrayContaining(['view', 'grep', 'glob', shell]));
  expect(tools).not.toContain('create');
  expect(tools).not.toContain('edit');
}, 60_000);

it('karar şemaya göre istenir, oturum kaldığı yerden sürer', async () => {
  replies = ['{"status":"ok","note":null}'];
  const schema = { type: 'object', properties: { status: { type: 'string' }, note: { type: 'string' } }, required: ['status'] };
  const first = await run({ schema });
  expect(requests[0]!.response_format).toMatchObject({ type: 'json_schema' });
  expect(first.events.at(-1)).toMatchObject({ type: 'done', data: { status: 'ok' } });
  // Ham JSON etkinlik olarak görünmez.
  expect(first.events.filter((e) => e.type === 'text')).toEqual([]);
  const { ref } = first.events.find((e) => e.type === 'session')!;
  const second = await run({ resumeRef: ref, prompt: 'devam et' });
  expect(second.events.at(-1)).toEqual({ type: 'done', text: 'bitti' });
  expect(JSON.stringify(requests.at(-1)!.messages)).toMatch(/yap[\s\S]*devam et/);
}, 60_000);

it('kota bitince kota hatası verir', async () => {
  replies = Array.from({ length: 20 }, () => ({ status: 402, code: 'quota_exceeded' }));
  await expect(run()).rejects.toBeInstanceOf(QuotaError);
}, 60_000);

it('durdurulunca çalışan komutla birlikte hemen kapanır', async () => {
  const stop = new AbortController();
  const running = run({ signal: stop.signal, authorize: () => { setTimeout(() => stop.abort(), 1000); return Promise.resolve({ allow: true, reason: '' }); } });
  replies = [[[shell, { command: 'node -e "setInterval(()=>{},1000)"', description: 'x', initial_wait: 60 }]]];
  await expect(running).rejects.toMatchObject({ name: 'AbortError' });
}, 60_000);

it('anlaşılmayan girdi ve bilinmeyen araç izin kurallarına takılır', () => {
  expect(toolsOf('view', { path: 5 })[0]).toEqual({ name: 'Read', input: { file_path: 5 } });
  expect(withoutSecrets('.\\.env:A=1\n.\\.env-2-B=2\n--\n.\\a.txt:3:.env dosyası\nalt\\x.pem:1\n.\\.env')).toBe('--\n.\\a.txt:3:.env dosyası');
  expect(judge('C:\\proje', 'task', {}).action).toBe('deny');
  expect(toolsOf(shell, { command: 'npm start', mode: 'async' })[0]!.input).toMatchObject({ run_in_background: true });
});

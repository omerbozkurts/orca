import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { codexAdapter } from '../src/providers/codex/adapter.ts';
import { QuotaError } from '../src/providers/quota.ts';
import type { AgentEvent, SessionRequest } from '../src/providers/types.ts';
import { tempDir } from './helpers.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- protokol iletisi
type Line = { argv?: string[]; env?: string[]; id?: string | number; method?: string; params?: Record<string, any>; result?: { decision?: string }; error?: object };
let dir: ReturnType<typeof tempDir>;
let cwd: string;
const log = () => readFileSync(process.env.SAHTE_CODEX_GUNLUK!, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Line);
const sent = (method: string) => log().find((l) => l.method === method)?.params;

beforeEach(() => {
  dir = tempDir();
  cwd = join(dir.path, '..', 'Proje ğü');
  mkdirSync(cwd);
  process.env.SAHTE_CODEX_GUNLUK = join(cwd, 'gunluk');
  process.env.SAHTE_CODEX = 'olagan';
  process.env.OPENAI_API_KEY = 'ortamdaki';
});
afterEach(() => {
  delete process.env.SAHTE_CODEX_GUNLUK;
  delete process.env.SAHTE_CODEX;
  delete process.env.OPENAI_API_KEY;
  dir.remove();
});

async function run(extra: Partial<SessionRequest> = {}) {
  const events: AgentEvent[] = [];
  const request: SessionRequest = {
    agentId: 'a', purpose: 'work', access: 'write', cwd, systemPrompt: 'Talimat', prompt: 'yap', model: 'gpt-x', resumeRef: undefined,
    schema: { type: 'object', properties: { status: { type: 'string' }, note: { type: 'string' } }, required: ['status'] },
    context: { items: [], autoCompact: true, compactWindow: 150_000 } as unknown as SessionRequest['context'],
    signal: new AbortController().signal, authorize: (tool) => Promise.resolve({ allow: tool !== 'Bash', reason: '' }), ...extra,
  };
  for await (const e of codexAdapter([process.execPath, [join(import.meta.dirname, 'sahte-codex.mjs')]]).run(request)) events.push(e);
  return events;
}

it('oturumla çalışır, her isteği Orca onaylar, anahtar kullanmaz', async () => {
  const events = await run();
  expect(events.at(-1)).toMatchObject({ type: 'done', data: { status: 'ok' } });
  expect((events.at(-1) as { data: object }).data).not.toHaveProperty('note');
  expect(events.filter((e) => e.type === 'tool_done')).toEqual([{ type: 'tool_done', name: 'Write', input: { file_path: 'a.txt' } }]);
  // Ham JSON etkinlik olarak görünmez.
  expect(events.filter((e) => e.type === 'text').map((e) => e.text)).toEqual(['Dosyaya bakıyorum']);
  expect(log().filter((l) => l.result?.decision).map((l) => l.result!.decision)).toEqual(['decline', 'accept']);
  // Ek yetki isteği hiçbir zaman verilmez.
  expect(log().find((l) => l.id === 'o3')!.error).toBeTruthy();
  expect(log()[0]!.env).toEqual([]);
  expect(log()[0]!.argv!.join(' ')).not.toContain('model_provider');
  // Klasör kullanıcının Codex ayarına güvenilir diye yazılmasın.
  expect(sent('thread/start')).toMatchObject({ sandbox: 'read-only', approvalPolicy: 'untrusted', config: { mcp_servers: { harici: { enabled: false } } } });
  expect(sent('turn/start')).toMatchObject({ sandboxPolicy: { type: 'workspaceWrite', networkAccess: false } });
});

it('okuma oturumu yazamaz, önceki konuşma sürdürülür', async () => {
  await run({ access: 'read', resumeRef: 't1' });
  expect(sent('thread/start')).toBeUndefined();
  expect(sent('thread/resume')).toMatchObject({ threadId: 't1' });
  expect(sent('turn/start')!.sandboxPolicy.type).toBe('readOnly');
});

it('API anahtarı yalnızca OpenAI bağlantısında, komut satırına yazılmadan verilir', async () => {
  await run({ target: { provider: 'openai', baseUrl: null, key: 'gizli-1' } });
  expect(log()[0]!.env).toEqual(['ORCA_OPENAI_KEY']);
  expect(readFileSync(process.env.SAHTE_CODEX_GUNLUK!, 'utf8')).not.toContain('gizli-1');
  expect(sent('account/read')).toBeUndefined();
});

it('dolan aboneliği kota, anahtarla açılmış oturumu hata sayar', async () => {
  process.env.SAHTE_CODEX = 'kota';
  await expect(run()).rejects.toThrow(QuotaError);
  process.env.SAHTE_CODEX = 'anahtarli';
  await expect(run()).rejects.toThrow('API anahtarıyla açılmış');
});

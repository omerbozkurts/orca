import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { NO_READ } from '../src/providers/claude/adapter.ts';

interface Block { type: string; content?: unknown }
let server: Server;
let dirs: string[];
const found: string[] = [];

// Gerçek Claude Code, model yerine bu yerel sunucuyla konuşur: bir kez Grep çağırır, sonucu saklar.
beforeEach(async () => {
  dirs = [0, 1].map(() => mkdtempSync(join(tmpdir(), 'orca-arama-')));
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += String(d); });
    req.on('end', () => {
      if (!req.url?.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
        res.writeHead(404).end('{}');
        return;
      }
      const { messages, tools = [], model } = JSON.parse(body) as { messages: { content: string | Block[] }[]; tools?: { name: string }[]; model: string };
      const last = messages.at(-1)!.content;
      const result = Array.isArray(last) ? last.find((c) => c.type === 'tool_result') : undefined;
      if (result) found.push(JSON.stringify(result.content));
      const call = !result && tools.some((t) => t.name === 'Grep');
      const send = (o: { type: string } & Record<string, unknown>) => res.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      send({ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      send({ type: 'content_block_start', index: 0, content_block: call ? { type: 'tool_use', id: 't', name: 'Grep', input: {} } : { type: 'text', text: '' } });
      send({ type: 'content_block_delta', index: 0, delta: call ? { type: 'input_json_delta', partial_json: '{"pattern":"DEGER","output_mode":"content"}' } : { type: 'text_delta', text: 'bitti' } });
      send({ type: 'content_block_stop', index: 0 });
      send({ type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } });
      send({ type: 'message_stop' });
      res.end();
    });
  });
  await new Promise<void>((ready) => { server.listen(0, '127.0.0.1', ready); });
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

it('Claude Code aramasında gizli dosyalar görünmez', { timeout: 60_000 }, async () => {
  const [cwd, config] = dirs as [string, string];
  const secret = ['.env', '.env.local', '.env.production', '.env.e2e', '.npmrc', 'id_rsa', 'credentials.json', 'x.pem'];
  for (const f of [...secret, '.env.example', 'a.txt']) writeFileSync(join(cwd, f), 'DEGER=1\n');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC|CLAUDE)/i.test(k)));
  const session = query({ prompt: 'x', options: {
    cwd, settingSources: [], settingsDelivery: 'initialize', persistSession: false, tools: ['Read', 'Grep'], maxTurns: 3, settings: { permissions: { deny: NO_READ } },
    env: { ...env, CLAUDE_CONFIG_DIR: config, ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ANTHROPIC_API_KEY: 'uydurma' },
    hooks: { PreToolUse: [{ hooks: [() => Promise.resolve({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } })] }] },
  } });
  for await (const m of session) if (m.type === 'result') break;
  expect(found.join()).toContain('a.txt');
  expect(found.join()).toContain('.env.example');
  for (const f of secret) expect(found.join()).not.toContain(`${f}:`);
});

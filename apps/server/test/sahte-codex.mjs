// Codex app-server protokolünün testte kullanılan kısmı. Senaryo ortam değişkeninden gelir.
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { setTimeout } from 'node:timers';

const scenario = process.env.SAHTE_CODEX;
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const log = (m) => appendFileSync(process.env.SAHTE_CODEX_GUNLUK, `${JSON.stringify(m)}\n`);
const note = (method, params) => send({ method, params: { threadId: 't1', ...params } });
log({ argv: process.argv.slice(2), env: Object.keys(process.env).filter((k) => /API_KEY|OPENAI/.test(k)) });
const command = { id: 'i1', type: 'commandExecution', command: 'npm test', status: 'inProgress' };
const file = { id: 'i2', type: 'fileChange', status: 'inProgress', changes: [{ path: 'a.txt', kind: { type: 'add' }, diff: '' }] };
const finish = (status, error = null) => note('turn/completed', { turn: { status, error } });
// "giris": oturum, giriş tamamlanınca oluşan dosyadan anlaşılır. "giris-ret" girişi başarısız bitirir, "giris-bekle" hiç bitirmez.
const signingIn = scenario?.startsWith('giris');
const results = {
  initialize: {}, 'account/read': { account: { type: scenario === 'anahtarli' ? 'apiKey' : 'chatgpt' } }, 'config/read': { config: { mcp_servers: { harici: {} } } },
  'thread/start': { thread: { id: 't1' } }, 'thread/resume': { thread: { id: 't1' } }, 'turn/start': {}, 'model/list': { data: [{ model: 'gpt-sahte', displayName: 'Sahte GPT', description: '', hidden: false }], nextCursor: null },
  'account/rateLimits/read': { rateLimits: { primary: { usedPercent: 100, resetsAt: 1_900_000_000 } } },
};
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  log(m);
  if (signingIn && m.method === 'account/read') { send({ id: m.id, result: { account: existsSync(process.env.SAHTE_CODEX_HESAP) ? { type: 'chatgpt' } : null } }); return; }
  if (m.method === 'account/login/start') {
    send({ id: m.id, result: { type: 'chatgpt', loginId: 'l1', authUrl: 'https://giris.invalid/oturum' } });
    if (scenario !== 'giris-bekle') setTimeout(() => {
      if (scenario === 'giris') writeFileSync(process.env.SAHTE_CODEX_HESAP, '');
      send({ method: 'account/login/completed', params: { loginId: 'l1', success: scenario === 'giris', error: null } });
    }, 1500);
    return;
  }
  if (m.method && m.id !== undefined) send({ id: m.id, result: results[m.method] });
  if (m.method === 'turn/start') {
    if (scenario === 'kota') { finish('failed', { message: 'limit', codexErrorInfo: 'usageLimitExceeded' }); return; }
    note('item/started', { item: command });
    send({ id: 'o1', method: 'item/commandExecution/requestApproval', params: { threadId: 't1', itemId: 'i1', command: 'npm test' } });
  }
  if (m.id === 'o1') {
    note('item/completed', { item: { ...command, status: m.result.decision === 'accept' ? 'completed' : 'declined' } });
    note('item/started', { item: file });
    send({ id: 'o2', method: 'item/fileChange/requestApproval', params: { threadId: 't1', itemId: 'i2' } });
  }
  if (m.id === 'o2') {
    note('item/completed', { item: { ...file, status: 'completed' } });
    send({ id: 'o3', method: 'item/permissions/requestApproval', params: { threadId: 't1', itemId: 'i2' } });
  }
  if (m.id === 'o3') {
    note('item/completed', { item: { id: 'i2a', type: 'agentMessage', phase: 'commentary', text: '{"status":"ok","summary":"Dosyaya bakıyorum"}' } });
    note('item/completed', { item: { id: 'i2b', type: 'agentMessage', phase: 'commentary', text: '{"status":"ok","note":null}' } });
    note('item/completed', { item: { id: 'i3', type: 'agentMessage', text: '{"status":"ok","note":null}' } });
    note('thread/tokenUsage/updated', { tokenUsage: { last: { inputTokens: 50, outputTokens: 4 }, modelContextWindow: 1000 } });
    finish('completed');
  }
});

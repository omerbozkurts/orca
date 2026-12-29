import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CopilotClient } from '@microsoft/copilot-sdk';
import type { CopilotRuntime } from '../src/providers/copilot/client.ts';

type Step = { kind: 'completed'; account: { accountId: string } } | { kind: 'failed'; reason: string } | { kind: 'plaintext-consent-required' };
const completed: Step = { kind: 'completed', account: { accountId: 'h1' } };

/** GitHub girişinin sahtesi. `finish` çağrılana kadar giriş sayfası bekler. */
export function fakeCopilot(delay?: number) {
  let signedIn = false;
  let finish: (result?: Step) => void = () => {};
  const consents: unknown[] = [];
  const accounts = () => (signedIn ? [{ accountId: 'h1', host: 'https://github.com', login: 'deneme' }] : []);
  const open = () => {
    let step = 0;
    let connected = false;
    return {
      start: () => { connected = true; return Promise.resolve(); }, stop: () => Promise.resolve(), forceStop: () => Promise.resolve(),
      getAuthStatus: () => Promise.resolve({ isAuthenticated: false }),
      // Gerçeği gibi, bağlanmadan kullanılamaz.
      get rpc() {
        if (!connected) throw new Error('Client is not connected');
        return {
          account: {
            authenticate: {
              begin: () => Promise.resolve({ flowId: 'a1' }),
              advance: (request: { allowPlaintext?: boolean }) => {
                consents.push(request.allowPlaintext);
                if (step++ === 0) return Promise.resolve({ kind: 'open-url', url: 'https://giris.invalid/github' });
                return new Promise<Step>((resolve) => {
                  finish = (result = completed) => { signedIn = result.kind === 'completed'; resolve(result); };
                  if (delay) setTimeout(finish, delay);
                });
              },
            },
            list: () => Promise.resolve(accounts()),
            getAllUsers: () => Promise.resolve(accounts().map(({ login, host }) => ({ authInfo: { type: 'user', login, host }, selectionId: 's1' }))),
          },
          models: {
            list: ({ selectionId }: { selectionId?: string }) => (selectionId === 's1'
              ? Promise.resolve({ models: [{ id: 'sahte-model', name: 'Sahte Model', vendor: 'Deneme' }, { id: 'kapali', name: 'Kapalı', policy: { state: 'disabled' } }] })
              : Promise.reject(new Error('Not authenticated'))),
          },
        };
      },
    } as unknown as CopilotClient;
  };
  const runtime: CopilotRuntime = { home: mkdtempSync(join(tmpdir(), 'orca-copilot-')), open };
  return { runtime, consents, finish: (result?: Step) => finish(result) };
}

/** OpenRouter'ın giriş ve model uçlarının sahtesi. Kodu yalnızca doğru gizli değerle anahtara çevirir. */
export async function fakeOpenRouter() {
  let challenge = '';
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    const json = (status: number, body: object) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (url.pathname === '/auth') {
      challenge = url.searchParams.get('code_challenge')!;
      const back = new URL(url.searchParams.get('callback_url')!);
      back.search = new URLSearchParams({ code: 'kod', state: url.searchParams.get('state')! }).toString();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<title>Giriş</title><a href="${back.href.replaceAll('&', '&amp;')}">Onayla</a>`);
      return;
    }
    if (url.pathname === '/api/v1/models') { json(200, { data: [{ id: 'deneme/model', name: 'Deneme' }] }); return; }
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      const { code, code_verifier: verifier } = JSON.parse(body) as { code: string; code_verifier: string };
      const valid = code === 'kod' && createHash('sha256').update(verifier).digest('base64url') === challenge;
      json(valid ? 200 : 403, valid ? { key: 'sk-or-sahte' } : { error: 'geçersiz' });
    });
  });
  await new Promise<void>((ready) => { server.listen(0, '127.0.0.1', ready); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { auth: `${base}/auth`, api: `${base}/api/v1`, close: () => { server.closeAllConnections(); server.close(); } };
}

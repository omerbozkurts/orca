import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { lang, tx, type LoginStatus } from '@orca/shared';
import { AppError } from '../errors.ts';
import { AppServer } from '../providers/codex/app-server.ts';
import { closeCopilot, saveAccount, type CopilotRuntime } from '../providers/copilot/client.ts';
import { subscriptionEnv } from './cli.ts';

const LIMIT = 10 * 60_000;
const failed = () => tx('Giriş tamamlanamadı. Yeniden dene.', 'Sign-in could not be completed. Try again.');

/** Tek bir giriş denemesi. `result`, giriş bitince tamamlanır, olmazsa hata verir. */
interface Flow { url: Promise<string>; result: Promise<unknown>; close: () => Promise<unknown> }
interface Attempt { flow: Flow; timer: NodeJS.Timeout }

/** Giriş her zaman sağlayıcının kendi sayfasında yapılır. Orca yalnızca adresi açar ve sonucu bekler. */
export class Login {
  readonly #open: () => Flow;
  #attempt: Attempt | undefined;
  #status: LoginStatus = { state: 'idle' };
  constructor(open: () => Flow) {
    this.#open = open;
  }

  status = () => this.#status;

  async start(): Promise<LoginStatus> {
    if (!this.#attempt) {
      const flow = this.#open();
      const timer = setTimeout(() => void this.#finish(attempt, { state: 'failed', error: tx('Giriş süresi doldu. Yeniden dene.', 'Sign-in timed out. Try again.') }), LIMIT);
      const attempt: Attempt = { flow, timer };
      this.#attempt = attempt;
      flow.url.then((url) => {
        if (this.#attempt === attempt) this.#status = { state: 'waiting', url };
      }, () => this.#finish(attempt, { state: 'idle' }));
      flow.result.then(
        () => this.#finish(attempt, { state: 'done' }),
        // Sayfa hiç açılamadıysa hatayı `start` bildirir.
        (error) => flow.url.then(() => this.#finish(attempt, { state: 'failed', error: error instanceof AppError ? error.message : failed() }), () => {}),
      );
    }
    return { state: 'waiting', url: await this.#attempt.flow.url };
  }

  async cancel() {
    if (this.#attempt) await this.#finish(this.#attempt, { state: 'idle' });
  }

  async #finish(attempt: Attempt, status: LoginStatus) {
    if (this.#attempt !== attempt) return;
    this.#attempt = undefined;
    this.#status = status;
    clearTimeout(attempt.timer);
    await attempt.flow.close();
  }
}

export const codexLogin = (command?: [string, string[]]) => new Login(() => {
  const server = new AppServer({ command, cwd: tmpdir(), env: subscriptionEnv() });
  const open = async () => {
    await server.initialize();
    const { authUrl } = await server.call<{ authUrl: string }>('account/login/start', { type: 'chatgpt' });
    if (!authUrl.startsWith('https://')) throw new AppError(502, tx('Codex geçerli bir giriş sayfası vermedi', 'Codex did not provide a valid sign-in page'));
    return authUrl;
  };
  const url = open();
  const wait = async () => {
    await url;
    for await (const { method, params } of server.messages()) {
      if (method !== 'account/login/completed') continue;
      if (params.success) return;
      break;
    }
    throw new AppError(502, failed());
  };
  return { url, result: wait(), close: () => server.close() };
});

const reasons = (): Record<string, string> => ({
  cancelled: tx('Giriş reddedildi. Yeniden dene.', 'Sign-in was declined. Try again.'),
  'tenant-denied': tx('Kurumun bu girişe izin vermiyor. Başka bir GitHub hesabıyla dene.', 'Your organization does not allow this sign-in. Try another GitHub account.'),
  'storage-declined': tx('Oturum bu bilgisayarda güvenli biçimde saklanamadı.', 'The session could not be stored securely on this computer.'),
});

export const copilotLogin = (runtime: CopilotRuntime) => new Login(() => {
  const client = runtime.open(tmpdir());
  // `rpc`, bağlantı kurulmadan okunamaz.
  const auth = () => client.rpc.account.authenticate;
  let flowId = '';
  const open = async () => {
    await client.start();
    ({ flowId } = await auth().begin({ kind: 'gitHub', method: 'web' }));
    const step = await auth().advance({ flowId });
    if (step.kind !== 'open-url' || !step.url.startsWith('https://')) throw new AppError(502, tx('GitHub giriş sayfası açılamadı', 'Could not open the GitHub sign-in page'));
    return step.url;
  };
  const url = open();
  const wait = async () => {
    await url;
    const step = await auth().advance({ flowId });
    if (step.kind === 'completed') return saveAccount(runtime, step.account.accountId);
    // Oturumun şifresiz dosyaya yazılması kabul edilmez.
    const reason = step.kind === 'plaintext-consent-required' ? 'storage-declined' : step.kind === 'failed' ? step.reason : '';
    throw new AppError(502, reasons()[reason] ?? failed());
  };
  return { url, result: wait(), close: () => closeCopilot(client) };
});

export const OPENROUTER = { auth: 'https://openrouter.ai/auth', api: 'https://openrouter.ai/api/v1' };

const page = (text: string) => `<!doctype html><html lang="${lang()}"><meta charset="utf-8"><title>Orca</title>
<body style="font:18px system-ui;display:grid;place-content:center;min-height:90vh;text-align:center"><p>${text}</p></body></html>`;

/** Tarayıcı girişten sonra yalnızca bu bilgisayardan ulaşılan geçici bir adrese döner. Kod, Orca'daki gizli değer olmadan işe yaramaz (PKCE). */
export const openRouterLogin = (save: (key: string) => Promise<unknown>, at = OPENROUTER) => new Login(() => {
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(24).toString('base64url');
  const abort = new AbortController();
  const { promise: result, resolve, reject } = Promise.withResolvers<unknown>();
  let used = false;

  const exchange = async (code: string) => {
    const res = await fetch(`${at.api}/auth/keys`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(20_000)]),
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
    });
    const { key } = (res.ok ? await res.json() : {}) as { key?: unknown };
    if (typeof key !== 'string' || !key) throw new AppError(502, tx('OpenRouter girişi onaylamadı. Yeniden dene.', 'OpenRouter did not approve the sign-in. Try again.'));
    abort.signal.throwIfAborted();
    await save(key);
  };

  const server = createServer((req, res) => {
    const query = new URL(req.url ?? '/', 'http://localhost').searchParams;
    const answer = (status: number, text: string, done?: () => void) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', connection: 'close', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
      res.end(page(text), done);
    };
    const given = Buffer.from(query.get('state') ?? '');
    const code = query.get('code');
    if (used || req.method !== 'GET' || !code || given.length !== state.length || !timingSafeEqual(given, Buffer.from(state))) {
      return answer(400, tx("Giriş tamamlanmadı. Orca'ya dönüp yeniden dene.", 'Sign-in was not completed. Go back to Orca and try again.'));
    }
    used = true;
    exchange(code).then(
      () => answer(200, tx("Oturum açıldı. Bu sekmeyi kapatıp Orca'ya dönebilirsin.", 'You are signed in. You can close this tab and go back to Orca.'), () => resolve(undefined)),
      (error) => answer(502, tx("Giriş tamamlanamadı. Orca'ya dönüp yeniden dene.", 'Sign-in could not be completed. Go back to Orca and try again.'), () => reject(error as Error)),
    );
  });
  const url = new Promise<string>((ready, failed) => {
    server.once('error', failed);
    server.listen(0, '127.0.0.1', () => {
      const target = new URL(at.auth);
      target.search = new URLSearchParams({
        callback_url: `http://localhost:${(server.address() as AddressInfo).port}/callback`,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state,
      }).toString();
      ready(target.href);
    });
  });
  return { url, result, close: async () => { abort.abort(); server.close(); } };
});

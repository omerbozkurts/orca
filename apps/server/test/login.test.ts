import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ConnectionService } from '../src/connections/service.ts';
import { memorySecrets } from '../src/connections/secrets.ts';
import { fakeCopilot, fakeOpenRouter } from './sahte-giris.ts';
import { start as startApp, tempDir, until, type App } from './helpers.ts';

let dir: ReturnType<typeof tempDir>;
let app: App;
let service: ConnectionService;
let codex: string;
let secrets: ReturnType<typeof memorySecrets>;
let github: ReturnType<typeof fakeCopilot>;
let openRouter: Awaited<ReturnType<typeof fakeOpenRouter>>;
const account = () => join(dir.path, '..', 'hesap');

beforeEach(async () => {
  dir = tempDir();
  app = await startApp(dir.path);
  Object.assign(process.env, { SAHTE_CODEX: 'giris', SAHTE_CODEX_GUNLUK: join(dir.path, '..', 'gunluk'), SAHTE_CODEX_HESAP: account() });
  secrets = memorySecrets();
  github = fakeCopilot();
  openRouter = await fakeOpenRouter();
  service = new ConnectionService(app.orca.repo, secrets, {
    codex: [process.execPath, [join(import.meta.dirname, 'sahte-codex.mjs')]], copilot: github.runtime, openRouter,
  });
  codex = app.orca.repo.connections().find((c) => c.provider === 'codex')!.id;
});
afterEach(async () => {
  await service.stop();
  openRouter.close();
  rmSync(github.runtime.home, { recursive: true, force: true });
  await app.close();
  delete process.env.SAHTE_CODEX;
  delete process.env.SAHTE_CODEX_GUNLUK;
  delete process.env.SAHTE_CODEX_HESAP;
  dir.remove();
});

it('giriş sayfasını verir, giriş bitince modeller gelir', async () => {
  await expect(service.models(codex)).rejects.toMatchObject({ status: 409, code: 'login' });
  const login = service.login(codex);
  // Çift tıklama ikinci bir giriş başlatmaz.
  const [first, second] = await Promise.all([login.start(), login.start()]);
  expect(first).toEqual({ state: 'waiting', url: 'https://giris.invalid/oturum' });
  expect(second).toEqual(first);
  await until(() => login.status().state === 'done');
  expect(await service.models(codex)).toMatchObject([{ id: 'gpt-sahte' }]);
});

it('başarısız giriş bildirilir ve yeniden denenebilir', async () => {
  process.env.SAHTE_CODEX = 'giris-ret';
  const login = service.login(codex);
  await login.start();
  await until(() => login.status().state === 'failed');
  expect(login.status().error).toContain('Yeniden dene');
  expect(await login.start()).toMatchObject({ state: 'waiting' });
});

it('vazgeçilen giriş kapanır', async () => {
  process.env.SAHTE_CODEX = 'giris-bekle';
  const login = service.login(codex);
  await login.start();
  expect(login.status().state).toBe('waiting');
  await login.cancel();
  expect(login.status()).toEqual({ state: 'idle' });
  expect(existsSync(account())).toBe(false);
});

it('API anahtarıyla açılmış Codex için de oturum istenir', async () => {
  process.env.SAHTE_CODEX = 'anahtarli';
  await expect(service.models(codex)).rejects.toMatchObject({ code: 'login' });
});

it('Claude hesabı için Orca içinden giriş sunulmaz', () => {
  const claude = app.orca.repo.connections().find((c) => c.provider === 'claude-code')!.id;
  expect(() => service.login(claude)).toThrow('oturum açılamaz');
});

it('GitHub hesabıyla girilir, açılan hesabın modelleri gelir', async () => {
  await expect(service.models('copilot')).rejects.toMatchObject({ status: 409, code: 'login' });
  const login = service.login('copilot');
  expect(await login.start()).toEqual({ state: 'waiting', url: 'https://giris.invalid/github' });
  github.finish();
  await until(() => login.status().state === 'done');
  expect(await service.models('copilot')).toEqual([{ id: 'sahte-model', name: 'Sahte Model', note: 'Deneme' }]);
});

it('GitHub oturumu şifresiz saklanacaksa giriş tamamlanmaz', async () => {
  const login = service.login('copilot');
  await login.start();
  github.finish({ kind: 'plaintext-consent-required' });
  await until(() => login.status().state === 'failed');
  expect(login.status().error).toContain('güvenli biçimde saklanamadı');
  expect(github.consents.every((c) => c === undefined)).toBe(true);
  await expect(service.models('copilot')).rejects.toMatchObject({ code: 'login' });
});

const openRouters = () => app.orca.repo.connections().filter((c) => c.label === 'OpenRouter');
/** Giriş sayfasındaki onay bağlantısının adresi. */
const approval = async (url: string) => new URL(/href="([^"]+)"/.exec(await (await fetch(url)).text())![1]!.replaceAll('&amp;', '&'));

it('OpenRouter girişi bağlantıyı kendisi ekler, anahtar kasada kalır', async () => {
  const login = service.login('openrouter');
  const { url } = await login.start();
  const back = await approval(url!);
  expect(back.hostname).toBe('localhost');
  expect((await fetch(back)).status).toBe(200);
  await until(() => login.status().state === 'done');
  const [connection] = openRouters();
  expect(connection).toMatchObject({ provider: 'compatible', baseUrl: openRouter.api });
  expect(JSON.stringify([connection, login.status()])).not.toContain('sk-or-sahte');
  expect(await service.models(connection!.id)).toMatchObject([{ id: 'deneme/model' }]);
  // Geçici adres kapanır.
  await expect(fetch(back)).rejects.toThrow();
});

it('başka bir sayfadan gelen OpenRouter kodu kabul edilmez', async () => {
  const login = service.login('openrouter');
  const back = await approval((await login.start()).url!);
  const forged = new URL(back);
  forged.searchParams.set('state', 'x'.repeat(back.searchParams.get('state')!.length));
  expect((await fetch(forged)).status).toBe(400);
  expect(login.status().state).toBe('waiting');
  const wrong = new URL(back);
  wrong.searchParams.set('code', 'uydurma');
  expect((await fetch(wrong)).status).toBe(502);
  await until(() => login.status().state === 'failed');
  expect(login.status().error).toContain('onaylamadı');
  expect(openRouters()).toEqual([]);
});

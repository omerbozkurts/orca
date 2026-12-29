import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Connection, FileContent, FileEntry, ModelOption, Project, Workspace } from '@orca/shared';
import { probe } from '../src/connections/probe.ts';
import { listApiModels } from '../src/connections/http.ts';
import { subscriptionEnv } from '../src/connections/cli.ts';
import { DEMO_PROJECT, demoAgentId } from '../src/org/demo.ts';
import { finish, gate, PORT, start, tempDir, until, viewOf, type App } from './helpers.ts';

const host = `127.0.0.1:${PORT}`;
const origin = `http://${host}`;
let app: App;
let dir: ReturnType<typeof tempDir>;
let root: string;
let cookie: string;

async function call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  const res = await app.inject({ method, url: `/api${url}`, headers: { host, origin, cookie }, ...(payload && { payload }) });
  return { status: res.statusCode, body: (res.body ? res.json() : undefined) as T };
}
const login = async () => {
  const res = await app.inject({ method: 'POST', url: '/api/session', headers: { host, origin } });
  cookie = String(res.headers['set-cookie']).split(';')[0]!;
};

beforeEach(async () => {
  dir = tempDir();
  root = join(dirname(dir.path), 'Benim Projem ğü');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'node_modules'));
  writeFileSync(join(root, 'src', 'çalış.ts'), 'export const a = 1;\n');
  writeFileSync(join(root, 'resim.bin'), Buffer.from([1, 0, 2]));
  writeFileSync(join(dirname(dir.path), 'gizli.txt'), 'gizli');
  app = await start(dir.path);
  await login();
});
afterEach(async () => {
  await app.close();
  dir.remove();
});

describe('projeler', () => {
  it('klasörü yalnızca orkestratörle açar, aynı klasör ikinci kez eklenmez, sekme kapanınca kayıt kalır', async () => {
    const { body: p } = await call<Project>('POST', '/projects', { path: root });
    expect(p).toMatchObject({ name: 'Benim Projem ğü', path: realpathSync.native(root), open: true, sample: false });
    expect((await call<Project>('POST', '/projects', { path: `"${root}"` })).body.id).toBe(p.id);
    expect((await call<Workspace>('GET', `/projects/${p.id}/org`)).body.agents.map((a) => a.kind)).toEqual(['orchestrator']);
    expect((await call<Workspace>('GET', `/projects/${p.id}/org`)).body.departments).toEqual([]);
    expect((await call('POST', `/projects/${p.id}/close`)).status).toBe(204);
    const all = (await call<Project[]>('GET', '/projects')).body;
    expect(all.find((x) => x.id === p.id)?.open).toBe(false);
  });

  it('sürücü kökünü, kullanıcı klasörünü ve göreli yolu reddeder', async () => {
    for (const path of [homedir(), dirname(homedir()), 'src', join(root, 'yok')]) {
      expect((await call('POST', '/projects', { path })).status).toBeGreaterThanOrEqual(400);
    }
  });

  it('dosyaları listeler ve okur, proje dışına çıkmaz', async () => {
    const { body: p } = await call<Project>('POST', '/projects', { path: root });
    const list = await call<FileEntry[]>('GET', `/projects/${p.id}/files`);
    expect(list.body.map((f) => [f.name, f.ignored])).toEqual([['node_modules', true], ['src', false], ['resim.bin', false]]);
    const read = (path: string) => call<FileContent>('GET', `/projects/${p.id}/file?path=${encodeURIComponent(path)}`);
    expect((await read('src/çalış.ts')).body.content).toContain('a = 1');
    expect((await read('resim.bin')).body.reason).toBe('binary');
    for (const path of ['../gizli.txt', '..\\gizli.txt', join(dirname(dir.path), 'gizli.txt')]) {
      expect((await read(path)).status).toBe(400);
    }
    symlinkSync(dirname(dir.path), join(root, 'kacak'), 'junction');
    expect((await read('kacak/gizli.txt')).status).toBe(400);
    rmSync(join(root, 'kacak'));
  });

  it('diskte değişen dosyaları canlı bildirir, bağımlılık klasörünü izlemez', async () => {
    const { body: p } = await call<Project>('POST', '/projects', { path: root });
    let changes: { path: string; kind: string }[] = [];
    const ws = await app.injectWS(`/api/events?projectId=${p.id}&afterSeq=0`, { headers: { host, origin, cookie } }, {
      onInit: (s) => { s.on('message', (d) => { const m = JSON.parse(String(d)); if (m.type === 'files') changes = m.changes; }); },
    });
    await new Promise((r) => setTimeout(r, 1200));
    writeFileSync(join(root, 'node_modules', 'x.js'), '1');
    writeFileSync(join(root, 'src', 'çalış.ts'), 'export const a = 2;\n');
    writeFileSync(join(root, 'yeni.ts'), '');
    await until(() => changes.length >= 2);
    expect(changes).toEqual(expect.arrayContaining([
      { path: 'src/çalış.ts', kind: 'modified' }, { path: 'yeni.ts', kind: 'added' },
    ]));
    rmSync(join(root, 'yeni.ts'));
    await until(() => changes.length === 1);
    ws.terminate();
  });

  it('simülasyon yalnızca örnek projeye yazar', async () => {
    const { body: p } = await call<Project>('POST', '/projects', { path: root });
    expect(() => app.orca.runs.create(p.id, 'Sayfa')).toThrow('örnek projede');
    app.orca.runs.create(DEMO_PROJECT, 'Sayfa');
    const view = await finish(app, viewOf(app).run!.id);
    expect(Object.keys(view.aiFiles)).toContain('src/IletisimFormu.tsx');
    expect((await call<FileEntry[]>('GET', `/projects/${DEMO_PROJECT}/files?path=docs`)).body[0]?.name).toBe('ekran-tanimi.md');
    expect((await call<FileEntry[]>('GET', `/projects/${p.id}/files?path=src`)).body.map((f) => f.name)).toEqual(['çalış.ts']);
  });
});

describe('bağlantılar ve modeller', () => {
  let server: Server;
  let baseUrl: string;
  let auth: (string | undefined)[];
  beforeEach(async () => {
    auth = [];
    server = createServer((req, res) => {
      auth.push(req.headers.authorization);
      if (req.url === '/yonlendir/models') return res.writeHead(302, { location: '/v1/models' }).end();
      if (req.url !== '/v1/models') return res.writeHead(404).end();
      if (req.headers.authorization === 'Bearer yanlis') return res.writeHead(401).end();
      return res.end(JSON.stringify({ data: [{ id: 'qwen3' }, { id: 'llama4' }] }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => new Promise<unknown>((r) => server.close(r)));

  const add = (extra: object = {}) => call<Connection>('POST', '/connections', { provider: 'compatible', label: 'Yerel', baseUrl: `${baseUrl}/v1/`, ...extra });

  it('uyumlu API eklenir, modeli bir ajana atanır ve kullanılırken silinemez', async () => {
    const { status, body: c } = await add({ apiKey: 'dogru' });
    expect(status).toBe(201);
    expect(c).toMatchObject({ hasKey: true, builtin: false });
    expect((await call<ModelOption[]>('GET', `/connections/${c.id}/models`)).body.map((m) => m.id)).toEqual(['llama4', 'qwen3']);
    expect(auth).toEqual(['Bearer dogru', 'Bearer dogru']);

    const manager = demoAgentId('yazilim-y');
    expect((await call('PUT', `/agents/${manager}/model`, { connectionId: c.id, model: 'qwen3' })).status).toBe(204);
    expect(viewOf(app).models[manager]).toEqual({ connectionId: c.id, model: 'qwen3' });
    const agents = app.orca.repo.agents(DEMO_PROJECT);
    expect(agents.filter((a) => a.connectionId === c.id).map((a) => a.id)).toEqual([manager]);

    expect((await call<{ error: string }>('DELETE', `/connections/${c.id}`)).body.error).toContain('Yazılım Yöneticisi');
    await call('PUT', `/agents/${manager}/model`, { connectionId: 'codex', model: 'gpt' });
    expect((await call('DELETE', `/connections/${c.id}`)).status).toBe(204);
  });

  it('anahtar veritabanına ve yanıtlara yazılmaz', async () => {
    await add({ apiKey: 'cok-gizli-anahtar' });
    expect(JSON.stringify((await call('GET', '/connections')).body)).not.toContain('cok-gizli');
    const db = new DatabaseSync(dir.path, { readOnly: true });
    expect(JSON.stringify(db.prepare('SELECT * FROM connections').all())).not.toContain('cok-gizli');
    db.close();
  });

  it('yanlış anahtar, kapalı sunucu ve eksik alan kaydedilmez; listesiz sunucu kabul edilir', async () => {
    expect((await add({ apiKey: 'yanlis' })).status).toBe(400);
    expect((await add({ baseUrl: 'http://127.0.0.1:1/v1' })).status).toBe(502);
    expect((await add({ baseUrl: undefined })).status).toBe(400);
    expect((await call('POST', '/connections', { provider: 'openai', label: 'x' })).status).toBe(400);
    expect(app.orca.repo.connections()).toHaveLength(2);
    expect((await add({ baseUrl: `${baseUrl}/listesiz` })).status).toBe(201);
  });

  it('anahtarı şifresiz uzak adrese veya yönlendirmeye göndermez', async () => {
    await expect(listApiModels({ provider: 'compatible', baseUrl: 'http://ornek.test/v1', key: 'k' })).rejects.toThrow('https');
    await expect(listApiModels({ provider: 'compatible', baseUrl: `${baseUrl}/yonlendir`, key: 'k' })).rejects.toThrow('ulaşılamadı');
    expect(auth).toHaveLength(1);
  });

  it('özel API: biçim, anahtar başlığı ve ek başlıklar kullanılır, değerleri geri verilmez', async () => {
    const seen: Record<string, unknown>[] = [];
    const custom = createServer((req, res) => {
      seen.push({ url: req.url, key: req.headers['api-key'], auth: req.headers.authorization, team: req.headers['x-ekip'], version: req.headers['anthropic-version'] });
      res.end(JSON.stringify({ data: [{ id: 'claude-ozel' }] }));
    });
    await new Promise<void>((r) => custom.listen(0, '127.0.0.1', r));
    const { status, body: c } = await add({
      baseUrl: `http://127.0.0.1:${(custom.address() as AddressInfo).port}/v1`, format: 'anthropic', apiKey: 'gizli-1', keyHeader: 'api-key', headers: { 'X-Ekip': 'gizli-2' },
    });
    expect(status).toBe(201);
    expect(c).toMatchObject({ format: 'anthropic', keyHeader: 'api-key', headerNames: ['X-Ekip'] });
    expect((await call<ModelOption[]>('GET', `/connections/${c.id}/models`)).body[0]?.name).toBe('claude-ozel');
    expect(seen[1]).toEqual({ url: '/v1/models?limit=1000', key: 'gizli-1', auth: undefined, team: 'gizli-2', version: '2023-06-01' });
    expect(JSON.stringify((await call('GET', '/connections')).body)).not.toContain('gizli-');
    expect((await add({ headers: { Host: 'x' } })).status).toBe(400);
    await new Promise((r) => custom.close(r));
  });

  it('model denemesi araç desteğini ayırt eder', async () => {
    const chat = createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => { raw += String(d); }).on('end', () => {
        const { model, tools } = JSON.parse(raw) as { model: string; tools?: unknown };
        if (model === 'yok') return res.writeHead(500).end('model yüklenemedi');
        if (model === 'aracsiz' && tools) return res.writeHead(400).end('tools not supported');
        const message = tools ? { content: null, tool_calls: [{ function: { name: 'deneme' } }] } : { content: 'tamam' };
        return res.end(JSON.stringify({ choices: [{ message }] }));
      });
    });
    await new Promise<void>((r) => chat.listen(0, '127.0.0.1', r));
    const target = { provider: 'compatible' as const, baseUrl: `http://127.0.0.1:${(chat.address() as AddressInfo).port}/v1`, key: 'k' };
    expect(await probe(target, 'aracli')).toMatchObject({ reply: true, tools: true });
    expect(await probe(target, 'aracsiz')).toMatchObject({ reply: true, tools: false });
    await expect(probe(target, 'yok')).rejects.toThrow('model yüklenemedi');
    await new Promise((r) => chat.close(r));
  });

  it('abonelik oturumuna API anahtarı geçirmez', () => {
    expect(subscriptionEnv({ PATH: 'x', ANTHROPIC_API_KEY: 'a', openai_api_key: 'b' })).toEqual({ PATH: 'x' });
  });
});

it('eski senaryoyla yarım kalan iş açılışta iptal edilir', async () => {
  const id = app.orca.runs.create(DEMO_PROJECT, 'Sayfa');
  await gate(app, 'clarification');
  await app.close();
  const db = new DatabaseSync(dir.path);
  db.prepare('UPDATE runs SET scenario_version = 1 WHERE id = ?').run(id);
  db.close();
  app = await start(dir.path);
  expect(viewOf(app).run?.status).toBe('cancelled');
});

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LaunchState } from '@orca/shared';
import { findAddress } from '../src/launch/address.ts';
import { detectLaunch } from '../src/launch/detect.ts';
import { Launcher } from '../src/launch/launcher.ts';
import { PORT, start, tempDir, type App } from './helpers.ts';

let root: string;
const write = (files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), text);
  }
};
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'orca çalıştır ')); });
afterEach(() => { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

describe('başlatma komutunu bulma', () => {
  const pkg = (value: object) => ({ 'package.json': JSON.stringify(value) });
  it.each<[string, Record<string, string>, string]>([
    ['geliştirme betiği önce gelir', pkg({ scripts: { start: 'x', dev: 'y' } }), 'npm run dev'],
    ['Türkçe betik', pkg({ scripts: { baslat: 'node a.js', test: 'x' } }), 'npm run baslat'],
    ['paket yöneticisi', { ...pkg({ scripts: { start: 'x' } }), 'pnpm-lock.yaml': '' }, 'pnpm run start'],
    ['betiksiz sunucu', { ...pkg({}), 'server.js': '', 'index.html': '' }, 'node server.js'],
    ['tarayıcıdaki app.js çalıştırılmaz', { 'app.js': '', 'index.html': '' }, ''],
    ['Rust', { 'Cargo.toml': '' }, 'cargo run'],
    ['bilinmeyen dosya adı komuta girmez', { 'a & calc.py': '' }, ''],
    ['bozuk package.json', { 'package.json': 'null' }, ''],
  ])('%s', async (_name, files, command) => {
    write(files);
    expect((await detectLaunch(root)).command).toBe(command);
  });
  it('Python dosyası ve paket kurulumu', async () => {
    write({ 'giris.py': '' });
    expect((await detectLaunch(root)).command).toMatch(/^python3? giris\.py$/);
    write(pkg({ scripts: { dev: 'x' }, dependencies: { a: '1' } }));
    expect((await detectLaunch(root)).setup).toBe('npm install');
    mkdirSync(join(root, 'node_modules'));
    expect((await detectLaunch(root)).setup).toBe('');
  });
});

it.each<[string, string | undefined]>([
  ['  Network: http://192.168.1.5:5173/\n  Local:   http://localhost:5173/', 'http://localhost:5173/'],
  ['API http://127.0.0.1:4000\nLocal: http://localhost:3000', 'http://localhost:3000'],
  ['Running on http://0.0.0.0:8000.', 'http://localhost:8000'],
  ['Port 3000 is in use, trying 3001\nListening on port 3001', 'http://localhost:3001'],
  ['Belgeler: https://ornek.com http://localhost.kotu.com', undefined],
])('adres bulma: %s', (text, url) => { expect(findAddress(text)?.url).toBe(url); });

describe('çalıştırma', () => {
  let app: App;
  let dir: ReturnType<typeof tempDir>;
  let id: string;
  let cookie: string;
  const headers = { host: `127.0.0.1:${PORT}`, origin: `http://127.0.0.1:${PORT}` };
  const call = async (method: 'GET' | 'POST' | 'DELETE', payload?: object, project = id) => {
    const res = await app.inject({ method, url: `/api/projects/${project}/launch`, headers: { ...headers, cookie }, ...(payload && { payload }) });
    return { status: res.statusCode, body: res.json<LaunchState>() };
  };
  const wait = async (ok: (s: LaunchState) => boolean) => {
    for (let i = 0; i < 200; i++) {
      const { body } = await call('GET');
      if (ok(body)) return body;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('Beklenen duruma ulaşılamadı');
  };
  const reachable = (url: string) => fetch(url).then(() => true, () => false);
  const SERVER = "const s=require('http').createServer((q,r)=>r.end('selam'));s.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+s.address().port));";

  beforeEach(async () => {
    dir = tempDir();
    app = await start(dir.path);
    const session = await app.inject({ method: 'POST', url: '/api/session', headers });
    cookie = String(session.headers['set-cookie']).split(';')[0]!;
    id = (await app.inject({ method: 'POST', url: '/api/projects', headers: { ...headers, cookie }, payload: { path: root } })).json<{ id: string }>().id;
  });
  afterEach(async () => { await app.close(); dir.remove(); });

  it('komutla başlar, adresi bulur, ikinci kez başlamaz ve durunca süreç kalmaz', async () => {
    write({ 'package.json': JSON.stringify({ scripts: { dev: 'node s.js' } }), 's.js': SERVER });
    expect((await call('POST', { command: 'npm run dev' })).body).toMatchObject({ running: true, saved: 'npm run dev' });
    const { url } = await wait((s) => !!s.url);
    expect(await (await fetch(url!)).text()).toBe('selam');
    expect((await call('POST', { command: 'npm run dev' })).status).toBe(409);
    expect((await call('DELETE')).body).toMatchObject({ running: false, url: null, exitCode: null, saved: 'npm run dev' });
    expect(await reachable(url!)).toBe(false);
  });

  it('sekme veya Orca kapanınca proje de durur', async () => {
    write({ 's.js': SERVER });
    await call('POST', { command: 'node s.js' });
    const first = (await wait((s) => !!s.url)).url!;
    await app.inject({ method: 'POST', url: `/api/projects/${id}/close`, headers: { ...headers, cookie } });
    expect(await reachable(first)).toBe(false);
    await call('POST', { command: 'node s.js' });
    const second = (await wait((s) => !!s.url)).url!;
    await app.close();
    expect(await reachable(second)).toBe(false);
  });

  it('Orca zorla kapatılınca da proje arkada kalmaz', async () => {
    write({ 'package.json': JSON.stringify({ scripts: { dev: 'node s.js' } }), 's.js': SERVER });
    // Durdurma kodu hiç çalışmasın diye başlatıcı ayrı bir süreçte tutulup öldürülür.
    const orca = spawn(process.execPath, ['--input-type=module', '-e', `
      const { Launcher } = await import(${JSON.stringify(new URL('../src/launch/launcher.ts', import.meta.url).href)});
      const launcher = new Launcher({ project: () => ({ path: process.argv[1] }), launch: () => null, setLaunch() {} });
      await launcher.start('p', 'npm run dev');
      setInterval(async () => { const { url } = await launcher.state('p'); if (url) console.log(url); }, 50);
    `, root], { stdio: ['ignore', 'pipe', 'inherit'] });
    const url = String((await once(orca.stdout, 'data'))[0]).split('\n')[0]!.trim();
    expect(await reachable(url)).toBe(true);
    orca.kill('SIGKILL');
    await expect.poll(() => reachable(url), { timeout: 10_000 }).toBe(false);
  });

  it('hatayla kapanan projenin çıktısı gizli değer olmadan gösterilir', async () => {
    write({ 'k.js': "console.error('Bozuk sk-abcdefghijklmnopqrstuv');process.exit(3)" });
    await call('POST', { command: 'node k.js' });
    const state = await wait((s) => !s.running);
    expect(state.exitCode).toBe(3);
    expect(state.output).toContain('Bozuk ***');
  });

  it('yalnızca sayfası olan proje komutsuz yayınlanır, gizli dosyalar kapalıdır', async () => {
    write({ 'index.html': 'merhaba', '.env': 'GIZLI=1' });
    const { body } = await call('POST', { command: '' });
    expect(body).toMatchObject({ running: true, page: true, saved: null });
    expect(await (await fetch(body.url!)).text()).toBe('merhaba');
    expect((await fetch(`${body.url}/.env`)).status).toBe(403);
    const foreign = await new Promise((done) => { get(body.url!, { headers: { host: 'kotu.com' } }, (res) => { res.resume(); done(res.statusCode); }); });
    expect(foreign).toBe(403);
    await call('DELETE');
    expect(await reachable(body.url!)).toBe(false);
  });

  it('başlarken gelen durdurma kaybolmaz', async () => {
    write({ 's.js': "require('fs').writeFileSync('iz','')" });
    const launcher = new Launcher(app.orca.repo);
    const starting = launcher.start(id, 'node s.js');
    await launcher.stop(id);
    await starting;
    expect((await launcher.state(id)).running).toBe(false);
    expect(existsSync(join(root, 'iz'))).toBe(false);
  });

  it('boş proje ve örnek proje çalıştırılmaz', async () => {
    expect((await call('POST', { command: '' })).status).toBe(409);
    expect((await call('GET')).body.running).toBe(false);
    expect((await call('POST', { command: 'a\nb' })).status).toBe(400);
    expect((await call('POST', { command: 'node x.js' }, 'demo')).status).toBe(409);
  });
});

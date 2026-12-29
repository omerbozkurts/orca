import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ServerMessage } from '@orca/shared';
import { DEMO_PROJECT } from '../src/org/demo.ts';
import { gate, PORT, start, tempDir, until, type App } from './helpers.ts';

const host = `127.0.0.1:${PORT}`;
const origin = `http://${host}`;
let app: App;
let dir: ReturnType<typeof tempDir>;
let cookie: string;

beforeEach(async () => {
  dir = tempDir();
  app = await start(dir.path);
  const res = await app.inject({ method: 'POST', url: '/api/session', headers: { host, origin } });
  cookie = String(res.headers['set-cookie']).split(';')[0]!;
});
afterEach(async () => {
  await app.close();
  dir.remove();
});

describe('yerel sunucu koruması', () => {
  const status = async (headers: Record<string, string>, method: 'GET' | 'POST' = 'GET', url = '/api/projects') =>
    (await app.inject({ method, url, headers })).statusCode;

  it('jetonsuz, yabancı Host ve yabancı Origin isteklerini reddeder', async () => {
    expect(await status({ host })).toBe(401);
    expect(await status({ host: 'kotu.example', cookie })).toBe(403);
    expect(await status({ host, origin: 'https://kotu.example', cookie })).toBe(403);
    expect(await status({ host, origin: 'https://kotu.example' }, 'POST', '/api/session')).toBe(403);
    expect(await status({ host }, 'POST', '/api/session')).toBe(403);
    expect(await status({ host, cookie })).toBe(200);
  });

  it('başka bir sayfanın içine gömülemez', async () => {
    for (const url of ['/', '/api/projects']) {
      const { headers } = await app.inject({ url, headers: { host } });
      expect(headers).toMatchObject({ 'content-security-policy': "frame-ancestors 'none'", 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff' });
    }
  });

  it('WebSocket bağlantısında da jeton ister', async () => {
    const url = `/api/events?projectId=${DEMO_PROJECT}&afterSeq=0`;
    await expect(app.injectWS(url, { headers: { host, origin } })).rejects.toThrow('401');
  });
});

describe('uçlar', () => {
  it('geçersiz gövdeyi reddeder', async () => {
    const res = await app.inject({
      method: 'POST', url: `/api/projects/${DEMO_PROJECT}/runs`, headers: { host, origin, cookie }, payload: { request: ' ' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('bağlanınca geçmişi, sonra canlı olayları sırayla gönderir', async () => {
    app.orca.runs.create(DEMO_PROJECT, 'Sayfa');
    await gate(app, 'clarification');
    const received: ServerMessage[] = [];
    const ws = await app.injectWS(`/api/events?projectId=${DEMO_PROJECT}&afterSeq=0`, { headers: { host, origin, cookie } }, {
      onInit: (socket) => { socket.on('message', (d) => received.push(JSON.parse(String(d)) as ServerMessage)); },
    });
    await until(() => received.length > 3);
    const hello = received[0]!;
    if (hello.type !== 'hello') throw new Error('Önce hello gelmeli');
    app.orca.contexts.update(`${DEMO_PROJECT}:backend`, { autoCompact: false });
    const seqs = await until(() => {
      const s = received.flatMap((m) => (m.type === 'event' ? [m.event.seq] : []));
      return s.at(-1)! > hello.lastSeq && s;
    });
    expect(seqs).toEqual(seqs.map((_, i) => seqs[0]! + i));
    ws.terminate();
  });
});

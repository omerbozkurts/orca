import { randomBytes, timingSafeEqual } from 'node:crypto';
import { tx } from '@orca/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';

const COOKIE = 'orca_session';

/**
 * Açık bir web sitesi yerel sunucuya istek atabilir. Üç denetim birlikte uygulanır:
 * Host (DNS yeniden bağlama), Origin (siteler arası istek) ve oturum jetonu.
 */
export function installGuard(app: FastifyInstance, ports: number[]) {
  const token = randomBytes(32).toString('base64url');
  const hosts = new Set(ports.flatMap((p) => [`127.0.0.1:${p}`, `localhost:${p}`]));
  const origins = new Set([...hosts].map((h) => `http://${h}`));

  const hasToken = (req: FastifyRequest) => {
    const value = req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    if (!value) return false;
    const a = Buffer.from(value);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  app.addHook('onRequest', async (req, reply) => {
    // Orca başka bir sayfanın içine gömülüp kullanıcıya fark ettirmeden tıklatılamaz.
    reply.headers({ 'content-security-policy': "frame-ancestors 'none'", 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff' });
    if (!hosts.has(req.headers.host ?? '')) return reply.code(403).send({ error: tx('Geçersiz Host', 'Invalid Host') });
    const { origin } = req.headers;
    if (origin !== undefined && !origins.has(origin)) return reply.code(403).send({ error: tx('Geçersiz Origin', 'Invalid Origin') });

    const path = req.url.split('?')[0]!;
    if (!path.startsWith('/api/')) return;
    const opening = path === '/api/session' && req.method === 'POST';
    const socket = req.headers.upgrade?.toLowerCase() === 'websocket';
    if ((opening || socket) && origin === undefined) return reply.code(403).send({ error: tx('Origin gerekli', 'Origin required') });
    if (!opening && !hasToken(req)) return reply.code(401).send({ error: tx('Oturum gerekli', 'Session required') });
  });

  app.post('/api/session', async (_req, reply) =>
    reply.header('set-cookie', `${COOKIE}=${token}; Path=/api; HttpOnly; SameSite=Strict`).code(204).send());
}

import { randomUUID } from 'node:crypto';
import type { Connection, ConnectionTest, CreateConnectionBody, ModelOption, UpdateConnectionBody } from '@orca/shared';
import type { Repository } from '../db/repository.ts';
import { AppError, conflict, notFound } from '../errors.ts';
import { listClaudeModels, listCodexModels } from './cli.ts';
import { listApiModels, type ApiProvider, type ApiTarget } from './http.ts';
import { probe } from './probe.ts';
import type { SecretStore } from './secrets.ts';

export class ConnectionService {
  readonly #repo: Repository;
  readonly #secrets: SecretStore;
  constructor(repo: Repository, secrets: SecretStore) {
    this.#repo = repo;
    this.#secrets = secrets;
  }

  async models(id: string): Promise<ModelOption[]> {
    const c = this.#repo.connection(id);
    if (!c) throw notFound('Bağlantı');
    if (c.provider === 'claude-code') return listClaudeModels();
    if (c.provider === 'codex') return listCodexModels();
    return listApiModels(await this.#target(c, c.provider));
  }

  /** Seviye karşılıkları ve fiyatlar. Çalışan oturumu değiştirmez, sonraki oturumda geçerlidir. */
  update(id: string, body: UpdateConnectionBody) {
    if (!this.#repo.connection(id)) throw notFound('Bağlantı');
    this.#repo.updateConnection(id, { ...(body.tiers && { tiers: body.tiers }), ...(body.prices && { prices: body.prices }) });
  }

  /** API bağlantısının adresi ve anahtarı. Oturum açan araçlarda boştur, anahtar oraya hiç ulaşmaz. */
  async target(c: Connection): Promise<ApiTarget | undefined> {
    return c.provider === 'claude-code' || c.provider === 'codex' ? undefined : this.#target(c, c.provider);
  }

  async #target(c: Connection, provider: ApiProvider): Promise<ApiTarget> {
    const key = c.hasKey ? await this.#secrets.get(c.id) : undefined;
    const headers = c.headerNames.length ? await this.#secrets.get(`${c.id}:headers`) : '{}';
    if ((c.hasKey && !key) || !headers) throw conflict('Kayıtlı API anahtarı bulunamadı. Bağlantıyı silip yeniden ekle.');
    return { provider, baseUrl: c.baseUrl, key, format: c.format, keyHeader: c.keyHeader, headers: JSON.parse(headers) as Record<string, string> };
  }

  /** Modele kısa bir istek gönderir. Az miktarda token harcar. */
  async test(id: string, model: string): Promise<ConnectionTest> {
    const c = this.#repo.connection(id);
    if (!c) throw notFound('Bağlantı');
    if (c.provider === 'claude-code' || c.provider === 'codex') throw new AppError(400, 'Bu araç dosya düzenlemeyi kendisi yapar, denemeye gerek yok');
    return probe(await this.#target(c, c.provider), model);
  }

  /** Bağlantı ancak sağlayıcı yanıt verirse kaydedilir. */
  async create(body: CreateConnectionBody): Promise<Connection> {
    const baseUrl = body.provider === 'compatible' ? body.baseUrl! : null;
    const custom = body.provider === 'compatible' ? { format: body.format, keyHeader: body.keyHeader ?? null, headers: body.headers } : {};
    await listApiModels({ provider: body.provider, baseUrl, key: body.apiKey, ...custom });
    const connection: Connection = {
      id: randomUUID(), provider: body.provider, label: body.label, baseUrl, hasKey: !!body.apiKey, builtin: false,
      format: custom.format ?? 'openai', keyHeader: custom.keyHeader ?? null, headerNames: Object.keys(custom.headers ?? {}), tiers: {}, prices: {},
    };
    if (body.apiKey) await this.#secrets.set(connection.id, body.apiKey);
    if (connection.headerNames.length) await this.#secrets.set(`${connection.id}:headers`, JSON.stringify(body.headers));
    this.#repo.insertConnection(connection);
    return connection;
  }

  async remove(id: string) {
    const c = this.#repo.connection(id);
    if (!c) throw notFound('Bağlantı');
    if (c.builtin) throw conflict('Bu bağlantı silinemez');
    const users = this.#repo.agentsUsing(id);
    if (users.length) throw conflict(`Bağlantıyı kullanan ajanlar var: ${[...new Set(users)].join(', ')}`);
    this.#repo.deleteConnection(id);
    if (c.hasKey) await this.#secrets.delete(id);
    if (c.headerNames.length) await this.#secrets.delete(`${id}:headers`);
  }
}

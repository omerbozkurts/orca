import { randomUUID } from 'node:crypto';
import { isSubscription, OPENROUTER_LOGIN, type Connection, type ConnectionTest, type CreateConnectionBody, type ModelOption, type UpdateConnectionBody, tx } from '@orca/shared';
import type { Repository } from '../db/repository.ts';
import { AppError, conflict, notFound } from '../errors.ts';
import { listClaudeModels, listCodexModels } from './cli.ts';
import { codexLogin, copilotLogin, OPENROUTER, openRouterLogin, type Login } from './login.ts';
import { listCopilotModels, type CopilotRuntime } from '../providers/copilot/client.ts';
import { listApiModels, type ApiProvider, type ApiTarget } from './http.ts';
import { probe } from './probe.ts';
import type { SecretStore } from './secrets.ts';

export interface LoginTools {
  copilot: CopilotRuntime;
  /** Testteki sahte Codex komutu. */
  codex?: [string, string[]] | undefined;
  /** Testteki sahte OpenRouter. */
  openRouter?: typeof OPENROUTER | undefined;
}

export class ConnectionService {
  readonly #repo: Repository;
  readonly #secrets: SecretStore;
  readonly #tools: LoginTools;
  readonly #logins: Record<string, Login>;
  constructor(repo: Repository, secrets: SecretStore, tools: LoginTools) {
    this.#repo = repo;
    this.#secrets = secrets;
    this.#tools = tools;
    const openRouter = tools.openRouter ?? OPENROUTER;
    this.#logins = {
      codex: codexLogin(tools.codex),
      copilot: copilotLogin(tools.copilot),
      [OPENROUTER_LOGIN]: openRouterLogin((apiKey) => this.create({ provider: 'compatible', label: 'OpenRouter', baseUrl: openRouter.api, apiKey, format: 'openai', headers: {} }), openRouter),
    };
  }

  async models(id: string): Promise<ModelOption[]> {
    const c = this.#repo.connection(id);
    if (!c) throw notFound('Bağlantı');
    if (c.provider === 'claude-code') return listClaudeModels();
    if (c.provider === 'codex') return listCodexModels(this.#tools.codex);
    if (c.provider === 'copilot') return listCopilotModels(this.#tools.copilot);
    return listApiModels(await this.#target(c, c.provider));
  }

  /** Yalnızca girişin başka uygulamalarda sunulmasına izin veren sağlayıcılar. Anthropic ve Google izin vermiyor (mimari bölüm 7.3). */
  login(id: string): Login {
    const c = this.#repo.connection(id);
    if (!c && id !== OPENROUTER_LOGIN) throw notFound('Bağlantı');
    const login = this.#logins[c?.provider ?? id];
    if (!login) throw new AppError(400, tx('Bu bağlantıda Orca içinden oturum açılamaz', 'You cannot sign in to this connection from Orca'));
    return login;
  }

  stop = () => Promise.all(Object.values(this.#logins).map((l) => l.cancel()));

  /** Seviye karşılıkları ve fiyatlar. Çalışan oturumu değiştirmez, sonraki oturumda geçerlidir. */
  update(id: string, body: UpdateConnectionBody) {
    if (!this.#repo.connection(id)) throw notFound('Bağlantı');
    this.#repo.updateConnection(id, { ...(body.tiers && { tiers: body.tiers }), ...(body.prices && { prices: body.prices }) });
  }

  /** API bağlantısının adresi ve anahtarı. Oturum açan araçlarda boştur, anahtar oraya hiç ulaşmaz. */
  async target(c: Connection): Promise<ApiTarget | undefined> {
    return isSubscription(c.provider) ? undefined : this.#target(c, c.provider);
  }

  async #target(c: Connection, provider: ApiProvider): Promise<ApiTarget> {
    const key = c.hasKey ? await this.#secrets.get(c.id) : undefined;
    const headers = c.headerNames.length ? await this.#secrets.get(`${c.id}:headers`) : '{}';
    if ((c.hasKey && !key) || !headers) throw conflict(tx('Kayıtlı API anahtarı bulunamadı. Bağlantıyı silip yeniden ekle.', 'The saved API key was not found. Delete the connection and add it again.'));
    return { provider, baseUrl: c.baseUrl, key, format: c.format, keyHeader: c.keyHeader, headers: JSON.parse(headers) as Record<string, string> };
  }

  /** Modele kısa bir istek gönderir. Az miktarda token harcar. */
  async test(id: string, model: string): Promise<ConnectionTest> {
    const c = this.#repo.connection(id);
    if (!c) throw notFound('Bağlantı');
    if (isSubscription(c.provider)) throw new AppError(400, tx('Bu araç dosya düzenlemeyi kendisi yapar, denemeye gerek yok', 'This tool edits files itself, no test needed'));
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
    if (c.builtin) throw conflict(tx('Bu bağlantı silinemez', 'This connection cannot be deleted'));
    const users = this.#repo.agentsUsing(id);
    if (users.length) throw conflict(tx(`Bağlantıyı kullanan ajanlar var: ${[...new Set(users)].join(', ')}`, `Some agents use this connection: ${[...new Set(users)].join(', ')}`));
    this.#repo.deleteConnection(id);
    if (c.hasKey) await this.#secrets.delete(id);
    if (c.headerNames.length) await this.#secrets.delete(`${id}:headers`);
  }
}

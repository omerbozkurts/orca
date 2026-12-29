import { tmpdir } from 'node:os';
import { query } from '@anthropic-ai/claude-agent-sdk';
import type { ModelOption } from '@orca/shared';
import { AppError } from '../errors.ts';
import { AppServer } from '../providers/codex/app-server.ts';

const TIMEOUT = 20_000;

/** Abonelik bağlantısında CLI'nin ücretli API anahtarına geçmesini önler (mimari bölüm 7.2). */
export function subscriptionEnv(env: NodeJS.ProcessEnv = process.env) {
  const blocked = /^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)|OPENAI_(API_KEY|BASE_URL)|CODEX_API_KEY)$/i;
  return Object.fromEntries(Object.entries(env).filter(([key]) => !blocked.test(key)));
}

/** Kullanıcı istemi göndermeden oturumu başlatır ve hesabın modellerini okur. */
export async function listClaudeModels(): Promise<ModelOption[]> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT);
  // eslint-disable-next-line require-yield
  async function* silent(): AsyncGenerator<never> {
    await new Promise<void>((resolve) => { abort.signal.addEventListener('abort', () => resolve(), { once: true }); });
  }
  const session = query({
    prompt: silent(),
    options: { abortController: abort, cwd: tmpdir(), env: subscriptionEnv(), settingSources: [], persistSession: false },
  });
  try {
    const account = await session.accountInfo();
    if (!account.email && !account.subscriptionType) throw new AppError(409, 'Claude Code oturumu açık değil. Terminalde "claude auth login" çalıştır.');
    // "default" ve takma adlar yerine gerçek model kimliği saklanır.
    const models = (await session.supportedModels()).filter((m) => m.value !== 'default')
      .map((m) => ({ id: m.resolvedModel ?? m.value, name: m.displayName, note: m.description }));
    return [...new Map(models.map((m) => [m.id, m])).values()];
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(502, abort.signal.aborted ? 'Claude Code zamanında yanıt vermedi' : 'Claude Code başlatılamadı');
  } finally {
    clearTimeout(timer);
    session.close();
    abort.abort();
  }
}

export async function listCodexModels(): Promise<ModelOption[]> {
  const server = new AppServer({ cwd: tmpdir(), env: subscriptionEnv() });
  try {
    await server.initialize();
    const { account } = await server.call<{ account: unknown }>('account/read', {});
    if (!account) throw new AppError(409, 'Codex oturumu açık değil. Terminalde "codex login" çalıştır.');
    const models: ModelOption[] = [];
    let cursor: string | null = null;
    do {
      const page: { data: { model: string; displayName: string; description: string; hidden: boolean }[]; nextCursor: string | null } =
        await server.call('model/list', { cursor });
      models.push(...page.data.filter((m) => !m.hidden).map((m) => ({ id: m.model, name: m.displayName, note: m.description })));
      cursor = page.nextCursor;
    } while (cursor);
    return models;
  } finally {
    await server.close();
  }
}

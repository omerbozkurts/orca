import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { subscriptionEnv } from '../../connections/cli.ts';
import { AppError } from '../../errors.ts';
import { QuotaError, quotaText } from '../quota.ts';
import type { AgentAdapter, AgentEvent, SessionRequest } from '../types.ts';
import { AppServer } from './app-server.ts';
import { unwrapCommand } from './command.ts';
import { dropNulls, strictSchema } from './schema.ts';

const KEY_ENV = 'ORCA_OPENAI_KEY';
const OPENAI_URL = 'https://api.openai.com/v1';

/** Onay sormadan iş yapan veya proje dışına çıkan özellikler kapalıdır. */
const OFF = [
  'apps', 'browser_use', 'browser_use_external', 'computer_use', 'image_generation', 'in_app_browser', 'multi_agent', 'hooks', 'plugins',
  'remote_plugin', 'goals', 'unified_exec', 'skill_mcp_dependency_install', 'shell_snapshot', 'view_image', 'tool_suggest', 'unified_exec_tty',
];

const GUIDE = process.platform === 'win32' ? `

# Komutlar
Komutlar PowerShell ile çalışır. Dosya okumak ve aramak için Get-Content, Get-ChildItem, Select-String ve git komutlarını göreli yollarla ve tek başına kullan, bunlar izin sormadan çalışır. Dosya yazmak için apply_patch kullan.` : `

# Komutlar
Dosya okumak ve aramak için cat, ls, grep ve git komutlarını göreli yollarla kullan, bunlar izin sormadan çalışır. Dosya yazmak için apply_patch kullan.`;

const QUOTA = new Set([
  'usageLimitExceeded', 'sessionBudgetExceeded', 'apiKeySpendLimitExceeded', 'projectSpendLimitExceeded', 'organizationSpendLimitExceeded',
  'gatewaySpendLimitExceeded', 'rateLimitExceeded',
]);

interface TurnError { message: string; codexErrorInfo: string | Record<string, unknown> | null; additionalDetails?: string | null }
interface Change { path: string; kind: { type: string; move_path?: string | null }; diff: string }
interface Item { id: string; type: string; text?: string; phase?: string | null; command?: string; status?: string; changes?: Change[] }
interface Usage { inputTokens: number; outputTokens: number }

const changesOf = (item: Item) => (item.changes ?? []).flatMap((c) => {
  const name = c.kind.type === 'add' ? 'Write' : 'Edit';
  return [c.path, c.kind.move_path].filter((p): p is string => !!p).map((path) => ({ name, input: { file_path: path } }));
});
const toolsOf = (item: Item): { name: string; input: Record<string, unknown> }[] =>
  item.type === 'commandExecution' ? [{ name: 'Bash', input: { command: unwrapCommand(item.command ?? '') } }] : item.type === 'fileChange' ? changesOf(item) : [];

/** Şemalı turda model ara mesajlarını da JSON yazar: yalnızca özeti gösterilir. */
function commentary(text: string): string | null {
  if (!text.trimStart().startsWith('{')) return text;
  try {
    const { summary } = JSON.parse(text) as { summary?: unknown };
    return typeof summary === 'string' && summary.trim() ? summary : null;
  } catch {
    return null;
  }
}

async function toError(server: AppServer, error: TurnError | null): Promise<AppError> {
  const info = typeof error?.codexErrorInfo === 'string' ? error.codexErrorInfo : '';
  const text = (error?.message ?? 'Codex oturumu hata verdi').replace(/\s+/g, ' ').slice(0, 400);
  if (QUOTA.has(info)) {
    const limits = await server.call<{ rateLimits?: { primary?: Limit; secondary?: Limit } }>('account/rateLimits/read', {}).catch(() => null);
    const full = [limits?.rateLimits?.primary, limits?.rateLimits?.secondary].filter((l) => l && l.usedPercent >= 100).map((l) => l!.resetsAt ?? 0);
    return new QuotaError(quotaText(Math.max(0, ...full)));
  }
  if (info === 'unauthorized') return new AppError(409, 'Codex oturumu veya API anahtarı kabul edilmedi. Bağlantıyı kontrol et');
  if (['modelNotFound', 'badRequest', 'contextWindowExceeded'].includes(info)) return new AppError(409, `Codex: ${text}`);
  return new AppError(502, `Codex: ${text}`);
}
interface Limit { usedPercent: number; resetsAt?: number | null }

/** Codex'in araması sayfaları kendisi açmaz, hazır dizinden okur (`cached`). `config` satırları TOML'dur. JSON metni geçerli TOML metnidir. */
function configOf(req: SessionRequest) {
  const lines = [...OFF.map((f) => `features.${f}=false`), `web_search="${req.web ? 'cached' : 'disabled'}"`, 'approvals_reviewer="user"'];
  if (!req.target) return lines;
  const url = req.target.baseUrl ?? OPENAI_URL;
  return [
    ...lines, 'model_provider="orca"',
    `model_providers.orca={ name = "Orca", base_url = ${JSON.stringify(url)}, env_key = "${KEY_ENV}", wire_api = "responses" }`,
    // Anahtar yalnızca Codex'e ulaşır, çalıştırdığı komutlar göremez.
    `shell_environment_policy.exclude=["${KEY_ENV}"]`,
  ];
}

/** `command` yalnızca testte sahte sunucu içindir. */
export const codexAdapter = (command?: [string, string[]]): AgentAdapter => ({
  web: true,
  async *run(req): AsyncGenerator<AgentEvent> {
    req.signal.throwIfAborted();
    const env = { ...subscriptionEnv(), ...(req.target?.key && { [KEY_ENV]: req.target.key }) };
    const server = new AppServer({ command, config: configOf(req), cwd: req.cwd, env });
    let closing: Promise<void> | undefined;
    const stop = () => { closing ??= server.close(); };
    req.signal.addEventListener('abort', stop, { once: true });
    try {
      await server.initialize();
      if (!req.target) {
        const { account } = await server.call<{ account: { type: string } | null }>('account/read', {});
        if (!account) throw new AppError(409, 'Codex oturumu açık değil. Terminalde "codex login" çalıştır');
        // Kullanıcı Codex'e anahtarla girdiyse kullanım ücretlidir, "oturum" bağlantısı bunu gizlememeli.
        if (account.type !== 'chatgpt') throw new AppError(409, 'Codex, ChatGPT hesabı yerine API anahtarıyla açılmış. "codex login" ile hesabına gir veya OpenAI API bağlantısı ekle');
      }
      const { config } = await server.call<{ config: { mcp_servers?: Record<string, unknown> } }>('config/read', { includeLayers: false, cwd: req.cwd });
      const mcp = Object.fromEntries(Object.keys(config.mcp_servers ?? {}).map((name) => [name, { enabled: false }]));
      const off = req.context.items.some((i) => i.kind === 'memory' && i.name === 'AGENTS.md' && !i.enabled);
      // Codex AGENTS.md'yi kendisi okur, projenin kuralları yalnızca CLAUDE.md'deyse eklenir.
      const memory = req.context.items.some((i) => i.kind === 'memory' && i.name === 'CLAUDE.md' && !i.enabled) ? ''
        : await readFile(join(req.cwd, 'AGENTS.md'), 'utf8').then(() => '', () => readFile(join(req.cwd, 'CLAUDE.md'), 'utf8').catch(() => ''));
      const thread = {
        cwd: req.cwd, model: req.model, approvalPolicy: 'untrusted',
        // Yazma izni burada verilirse Codex klasörü kullanıcının ayar dosyasına güvenilir diye yazar. İzin turda verilir.
        sandbox: 'read-only',
        developerInstructions: `${req.systemPrompt}${GUIDE}${memory && `\n\n# CLAUDE.md\n${memory.slice(0, 32_000)}`}`,
        config: {
          ...(Object.keys(mcp).length && { mcp_servers: mcp }), ...(off && { project_doc_max_bytes: 0 }),
          ...(req.context.autoCompact && { model_auto_compact_token_limit: req.context.compactWindow }),
        },
      };
      const { thread: { id: threadId } } = req.resumeRef
        ? await server.call<{ thread: { id: string } }>('thread/resume', { ...thread, threadId: req.resumeRef, excludeTurns: true })
        : await server.call<{ thread: { id: string } }>('thread/start', { ...thread, ephemeral: false });
      yield { type: 'session', ref: threadId };
      await server.call('turn/start', {
        threadId, input: [{ type: 'text', text: req.prompt, text_elements: [] }], model: req.model, approvalPolicy: 'untrusted',
        sandboxPolicy: req.access === 'read' ? { type: 'readOnly', networkAccess: false }
          : { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true },
        ...(req.schema && { outputSchema: strictSchema(req.schema) }),
      });
      yield* turn(server, req, threadId);
    } finally {
      req.signal.removeEventListener('abort', stop);
      stop();
      await closing;
    }
  },
});

async function* turn(server: AppServer, req: SessionRequest, threadId: string): AsyncGenerator<AgentEvent> {
  const items = new Map<string, Item>();
  let answer = '';
  let last: { usage: Usage; window: number } | undefined;
  for await (const { id, method, params } of server.messages()) {
    if (id !== undefined) {
      const item = items.get(String(params.itemId));
      const asked = method === 'item/commandExecution/requestApproval' && typeof params.command === 'string'
        ? [{ name: 'Bash', input: { command: unwrapCommand(params.command) } }]
        : method === 'item/fileChange/requestApproval' && item && !params.grantRoot ? changesOf(item) : [];
      if (!asked.length) {
        if (method.endsWith('/requestApproval') && !method.includes('permissions')) server.respond(id, { decision: 'decline' });
        else server.refuse(id);
        continue;
      }
      let allow = true;
      for (const a of asked) allow &&= (await req.authorize(a.name, a.input)).allow;
      server.respond(id, { decision: allow ? 'accept' : 'decline' });
      continue;
    }
    if (params.threadId !== threadId) continue;
    const item = params.item as Item | undefined;
    switch (method) {
      case 'item/started':
        items.set(item!.id, item!);
        for (const t of toolsOf(item!)) yield { type: 'tool', ...t };
        break;
      case 'item/completed':
        if (item!.type === 'agentMessage' && item!.text?.trim()) {
          if (item!.phase !== 'commentary') answer = item!.text;
          // Şemalı turda son mesaj JSON'dur, etkinlik olarak gösterilmez.
          const text = !req.schema ? item!.text : item!.phase === 'commentary' ? commentary(item!.text) : null;
          if (text) yield { type: 'text', text };
        }
        if (item!.status === 'completed') for (const t of toolsOf(item!)) yield { type: 'tool_done', ...t };
        break;
      case 'thread/tokenUsage/updated': {
        const usage = params.tokenUsage as { last: Usage; modelContextWindow: number | null };
        last = { usage: usage.last, window: usage.modelContextWindow ?? 200_000 };
        yield { type: 'usage', inputTokens: usage.last.inputTokens, outputTokens: usage.last.outputTokens };
        break;
      }
      case 'turn/completed': {
        const { status, error } = params.turn as { status: string; error: TurnError | null };
        if (status !== 'completed') throw await toError(server, error);
        if (last) {
          const fixed = Math.min(last.usage.inputTokens, Math.ceil(req.systemPrompt.length / 4));
          yield {
            type: 'context', windowTokens: last.window, messageTokens: last.usage.inputTokens + last.usage.outputTokens - fixed,
            items: [{ kind: 'system', name: 'Sistem talimatı', tokens: fixed }],
          };
        }
        if (!req.schema) {
          yield { type: 'done', text: answer };
          return;
        }
        let data: unknown;
        try { data = dropNulls(JSON.parse(answer)); } catch { /* geçersiz karar motorda bir kez geri gönderilir */ }
        yield { type: 'done', text: answer, data };
        return;
      }
    }
  }
}

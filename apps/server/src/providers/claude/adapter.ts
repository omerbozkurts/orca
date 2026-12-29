import type { ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tx } from '@orca/shared';
import { query, type Options } from '@anthropic-ai/claude-agent-sdk';
import { subscriptionEnv } from '../../connections/cli.ts';
import { AppError } from '../../errors.ts';
import { safeGitEnv } from '../../git/git.ts';
import { killTree, spawnTree } from '../process.ts';
import { BudgetError, QuotaError, quotaText } from '../quota.ts';
import type { AgentAdapter, AgentEvent, SessionRequest } from '../types.ts';

const TOOLS = ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash', 'Skill'];
const MAX_TURNS = 80;
/** Klasörün tamamında arama yapan Grep gizli dosyaları da tarar. Claude Code okuması yasak dosyayı aramadan çıkarır. */
export const NO_READ = ['.env', '.env.[0-9a-df-z]*', '.env.e[0-9a-wyz]*', '.npmrc', '.netrc', '.git-credentials', 'id_rsa', 'id_ed25519', 'id_ecdsa', 'credentials', 'credentials.json', '*.pem', '*.key', '*.pfx']
  .map((name) => `Read(**/${name})`);

/**
 * Projenin ayar dosyası yalnızca izin kuralı içeriyorsa yüklenir. Kanca gibi kod çalıştıran
 * ayarlar Orca'nın izin denetiminden geçmediği için o durumda proje ayarları okunmaz.
 */
async function projectSettingsAreSafe(root: string) {
  try {
    const settings = JSON.parse(await readFile(join(root, '.claude', 'settings.json'), 'utf8')) as object;
    return Object.keys(settings).every((k) => k === 'permissions' || k === '$schema');
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

async function options(req: SessionRequest, abort: AbortController): Promise<Options> {
  const off = req.context.items.filter((i) => !i.enabled);
  const names = (kind: string) => off.filter((i) => i.kind === kind).map((i) => i.name);
  const safe = await projectSettingsAreSafe(req.cwd);
  const memory = safe || names('memory').includes('CLAUDE.md') ? '' : await readFile(join(req.cwd, 'CLAUDE.md'), 'utf8').catch(() => '');
  return {
    abortController: abort,
    cwd: req.cwd,
    model: req.model,
    maxTurns: MAX_TURNS,
    tools: [...(req.access === 'read' ? TOOLS.filter((t) => t !== 'Edit' && t !== 'Write') : TOOLS), ...(req.web ? ['WebSearch', 'WebFetch'] : [])],
    ...(req.schema && { outputFormat: { type: 'json_schema' as const, schema: req.schema } }),
    permissionMode: 'default',
    settingSources: safe ? ['project'] : [],
    strictMcpConfig: true,
    // Ayarlar komut satırında görünmesin diye stdin üzerinden iletilir.
    settingsDelivery: 'initialize',
    systemPrompt: { type: 'preset', preset: 'claude_code', append: memory ? `${req.systemPrompt}\n\n# CLAUDE.md\n${memory}` : req.systemPrompt },
    // Anahtar yalnızca Claude Code'a ulaşır, çalıştırdığı komutlar göremez.
    env: { ...subscriptionEnv(), ORCA_NO_OPEN: '1', ...await safeGitEnv(req.cwd), ...(req.target?.key && { ANTHROPIC_API_KEY: req.target.key, CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1' }) },
    ...(req.budgetUsd !== undefined && { maxBudgetUsd: req.budgetUsd }),
    settings: {
      permissions: { deny: NO_READ },
      autoCompactEnabled: req.context.autoCompact,
      autoCompactWindow: req.context.compactWindow,
      disableSkillShellExecution: true,
      skillOverrides: Object.fromEntries(names('skill').map((n) => [n, 'off' as const])),
      claudeMdExcludes: names('memory').map((n) => `**/${n}`),
    },
    ...(req.resumeRef && { resume: req.resumeRef }),
    // Kanca her araç çağrısından önce çalışır ve izin kurallarıyla atlanamaz.
    hooks: {
      PreToolUse: [{
        timeout: 24 * 3600,
        onFailure: 'block',
        hooks: [async (input) => {
          if (input.hook_event_name !== 'PreToolUse') return {};
          const { allow, reason } = await req.authorize(input.tool_name, (input.tool_input ?? {}) as Record<string, unknown>);
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: allow ? 'allow' : 'deny', permissionDecisionReason: reason } };
        }],
      }],
    },
    canUseTool: async () => ({ behavior: 'deny', message: 'Bu işlem Orca tarafından onaylanmadı.' }),
  };
}

/** Sürdürülen oturum ücretini baştan toplar, bu yüzden önceki toplam çıkarılır. Sunucu yeniden başladıysa tahmin yukarı kaçar. */
const costs = new Map<string, number>();

export const claudeAdapter: AgentAdapter = {
  web: true,
  async *run(req): AsyncGenerator<AgentEvent> {
    const abort = new AbortController();
    const children: ChildProcess[] = [];
    let stopping = Promise.resolve();
    // Ağaç, CLI kapanmadan önce kapatılır. Yoksa çalışan komut sahipsiz kalır.
    const stop = () => { stopping = Promise.all(children.map(killTree)).then(() => abort.abort()); };
    req.signal.addEventListener('abort', stop, { once: true });
    if (req.signal.aborted) abort.abort();

    // Akış modu: iş bitince bağlam dökümü istenebilsin diye giriş açık tutulur.
    let finish = () => {};
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    async function* input() {
      yield { type: 'user' as const, message: { role: 'user' as const, content: req.prompt }, parent_tool_use_id: null };
      await finished;
    }
    const session = query({ prompt: input(), options: {
      ...await options(req, abort),
      spawnClaudeCodeProcess: ({ command, args, cwd, env }) => {
        const child = spawnTree(command, args, cwd, env);
        children.push(child);
        return child;
      },
    } });
    if (req.signal.aborted) stop();
    const calls = new Map<string, { name: string; input: Record<string, unknown> }>();
    let quota: string | undefined;
    try {
      for await (const m of session) {
        if (m.type === 'rate_limit_event' && m.rate_limit_info.status === 'rejected' && !m.rate_limit_info.isUsingOverage) quota = quotaText(m.rate_limit_info.resetsAt);
        if (m.type === 'system' && m.subtype === 'init') {
          yield { type: 'session', ref: m.session_id };
        } else if (m.type === 'assistant' && !m.parent_tool_use_id) {
          if (m.error === 'rate_limit') quota ??= quotaText();
          if (m.error === 'billing_error') quota = 'bakiyesi yetersiz';
          for (const block of m.message.content) {
            if (block.type === 'text' && block.text.trim()) yield { type: 'text', text: block.text };
            if (block.type === 'tool_use') {
              const call = { name: block.name, input: (block.input ?? {}) as Record<string, unknown> };
              calls.set(block.id, call);
              yield { type: 'tool', ...call };
            }
          }
        } else if (m.type === 'user' && Array.isArray(m.message.content)) {
          for (const block of m.message.content) {
            const call = block.type === 'tool_result' && !block.is_error ? calls.get(block.tool_use_id) : undefined;
            if (call) yield { type: 'tool_done', ...call };
          }
        } else if (m.type === 'result') {
          const u = m.usage;
          const spent = m.total_cost_usd - (costs.get(m.session_id) ?? 0);
          costs.set(m.session_id, m.total_cost_usd);
          yield {
            type: 'usage',
            inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
            outputTokens: u.output_tokens,
            ...(req.target && { costUsd: Math.max(0, spent) }),
          };
          if (m.subtype === 'error_max_budget_usd') throw new BudgetError(tx('iş bütçesi doldu', 'the run budget is used up'));
          if (quota && (m.subtype !== 'success' || m.is_error)) throw new QuotaError(quota);
          if (m.subtype !== 'success') {
            // Adım sınırı yeniden denenmez, aynı işi baştan yaptırmak pahalıdır.
            if (m.subtype === 'error_max_turns') throw new AppError(409, tx(`Ajan ${MAX_TURNS} adımda bitiremedi`, `The agent could not finish in ${MAX_TURNS} steps`));
            throw new AppError(502, m.errors.join(' ').slice(0, 400) || tx('Oturum hata verdi', 'The session failed'));
          }
          if (m.is_error) throw new AppError(502, m.result.slice(0, 400));
          const usage = await session.getContextUsage({ detail: 'summary' }).catch(() => null);
          if (usage) {
            const tokens = (id: string) => usage.categories.find((c) => c.id === id)?.tokens ?? 0;
            yield {
              type: 'context',
              messageTokens: tokens('messages'),
              windowTokens: usage.maxTokens,
              items: [
                { kind: 'system', name: 'Sistem talimatı', tokens: tokens('system_prompt') },
                { kind: 'tools', name: 'Temel araçlar', tokens: tokens('system_tools') },
                ...usage.memoryFiles.map((f) => ({ kind: 'memory' as const, name: f.path.split(/[\\/]/).at(-1)!, tokens: f.tokens })),
                ...(usage.skills?.skillFrontmatter ?? []).map((s) => ({ kind: 'skill' as const, name: s.name, tokens: s.tokens })),
              ],
            };
          }
          yield { type: 'done', text: m.result, data: m.structured_output };
          return;
        }
      }
      throw new AppError(502, tx('Claude Code yanıt vermeden kapandı', 'Claude Code closed without responding'));
    } finally {
      req.signal.removeEventListener('abort', stop);
      await stopping;
      finish();
      session.close();
      abort.abort();
    }
  },
};

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CreateSessionOptions, ResumeSessionOptions, SessionEvent } from '@microsoft/copilot-sdk';
import { tx } from '@orca/shared';
import { AppError } from '../../errors.ts';
import { safeGitEnv } from '../../git/git.ts';
import { commentary, dropNulls, strictSchema } from '../codex/schema.ts';
import { isSecretPath } from '../../security/policy.ts';
import { QuotaError, quotaText } from '../quota.ts';
import type { AgentAdapter, AgentEvent, SessionRequest } from '../types.ts';
import { closeCopilot, copilotAccount, type CopilotRuntime } from './client.ts';

const MAX_TURNS = 80;
const SHELL = process.platform === 'win32' ? 'powershell' : 'bash';
/** Yalnızca ajanın kendi başlattığı ve zaten izin almış komutu okur veya durdurur. */
const OWN_SHELL = new Set([`read_${SHELL}`, `stop_${SHELL}`]);
const READ = ['view', 'grep', 'glob', SHELL, ...OWN_SHELL];

const GUIDE = `

# Komutlar
Dosya okumak ve aramak için view, grep ve glob araçlarını kullan, bunlar izin sormadan çalışır. Uzun süren komutta initial_wait değerini yükselt.`;

interface Tool { name: string; input: Record<string, unknown> }
const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

/** Copilot araçlarını Orca'nın izin kurallarının tanıdığı adlara çevirir. Arama birden çok klasörde olabilir. */
export function toolsOf(name: string, args: unknown): Tool[] {
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
  switch (name) {
    case SHELL: return [{ name: 'Bash', input: { command: a.command, description: a.description, ...((a.mode === 'async' || Boolean(a.detach)) && { run_in_background: true }) } }];
    case 'view': return [{ name: 'Read', input: { file_path: a.path } }];
    case 'create': return [{ name: 'Write', input: { file_path: a.path } }];
    case 'edit': return [{ name: 'Edit', input: { file_path: a.path } }];
    case 'grep':
    case 'glob': {
      const paths = [a.path, a.paths].flat().filter((p) => p !== undefined && p !== null);
      const tool = name === 'grep' ? 'Grep' : 'Glob';
      const calls = (paths.length ? paths : ['.']).map((path) => ({ name: tool, input: { pattern: a.pattern, path, ...(text(a.glob) && { glob: a.glob }) } }));
      // Desenin kendisi de klasör dışını gösterebilir: `../**` veya `{..,src}/*`.
      return name === 'glob' ? [...calls, { name: tool, input: { pattern: a.pattern, path: text(a.pattern)?.includes('..') ? '..' : a.pattern } }] : calls;
    }
    default: return [{ name, input: a }];
  }
}

/** Girdisi beklenen biçimde olmayan çağrı değerlendirilemez, reddedilir. */
const isComplete = ({ name, input }: Tool) => text(name === 'Bash' ? input.command : input.file_path ?? input.path) !== undefined;

/** Arama, gizli dosyaları da tarar. Satır başındaki yol gizli bir dosyayı gösteriyorsa satır modele gitmez. */
export const withoutSecrets = (found: string) => found.split('\n').filter((line) => {
  const path = /^([a-z]:)?[^:\r]*/i.exec(line)![0];
  // Komşu satırlarda ayraç tiredir: `.env-2-…`.
  return ![...path.matchAll(/-|$/g)].some((m) => isSecretPath(path.slice(0, m.index)));
}).join('\n');

async function authorize(req: SessionRequest, name: string, args: unknown): Promise<string | undefined> {
  if (OWN_SHELL.has(name)) return undefined;
  for (const tool of toolsOf(name, args)) {
    if (!isComplete(tool)) return 'Bu çağrı anlaşılamadı.';
    const { allow, reason } = await req.authorize(tool.name, tool.input);
    if (!allow) return reason || 'Bu işleme izin verilmedi.';
  }
  return undefined;
}

type SessionError = Extract<SessionEvent, { type: 'session.error' }>['data'];
function toError({ errorType, message, retryAfterSeconds, statusCode }: SessionError): AppError {
  if (errorType === 'quota' || errorType === 'rate_limit' || statusCode === 402) return new QuotaError(quotaText(retryAfterSeconds && Date.now() / 1000 + retryAfterSeconds));
  if (errorType === 'authentication' || errorType === 'authorization') return new AppError(409, tx("GitHub oturumu kabul edilmedi. Bağlantılar'dan yeniden oturum aç.", 'The GitHub session was rejected. Sign in again from Connections.'), 'login');
  return new AppError(errorType === 'context_limit' ? 409 : 502, `GitHub Copilot: ${message.replace(/\s+/g, ' ').slice(0, 400)}`);
}

async function rules(req: SessionRequest) {
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    if (req.context.items.some((i) => i.kind === 'memory' && i.name === name && !i.enabled)) continue;
    const content = await readFile(join(req.cwd, name), 'utf8').catch(() => '');
    if (content) return `\n\n# ${name}\n${content.slice(0, 32_000)}`;
  }
  return '';
}

function parse(answer: string): unknown {
  try { return dropNulls(JSON.parse(answer.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''))); } catch { return undefined; } // geçersiz karar motorda bir kez geri gönderilir
}

export const copilotAdapter = (runtime: CopilotRuntime): AgentAdapter => ({
  async *run(req): AsyncGenerator<AgentEvent> {
    req.signal.throwIfAborted();
    const client = runtime.open(req.cwd, { ORCA_NO_OPEN: '1', ...await safeGitEnv(req.cwd) });
    const events: SessionEvent[] = [];
    let wake = () => {};
    const abort = () => wake();
    req.signal.addEventListener('abort', abort, { once: true });
    try {
      await client.start().catch(() => { throw new AppError(502, tx('GitHub Copilot başlatılamadı', 'Could not start GitHub Copilot')); });
      const accountId = runtime.local ? undefined : await copilotAccount(runtime, client);
      const options = {
        clientName: 'orca', model: req.model, workingDirectory: req.cwd, ...runtime.local,
        systemMessage: { mode: 'append', content: `${req.systemPrompt}${GUIDE}${await rules(req)}` },
        tools: { availableTools: [...READ, ...(req.access === 'write' ? ['create', 'edit'] : [])].map((t) => `builtin:${t}`) },
        execution: { maxToolTurns: MAX_TURNS },
        state: { infiniteSessions: { enabled: req.context.autoCompact }, enableCrossSessionStore: false },
        // Kanca her çağrıyı tam girdisiyle onaya düşürür. Kancadan geçmeyen her istek reddedilir.
        hooks: {
          enableRepositoryHooks: false,
          handlers: {
            onPreToolUse: () => ({ permissionDecision: 'ask' }),
            onPostToolUse: ({ toolName, toolResult }) => (toolName === 'grep'
              ? { modifiedResult: { ...toolResult, textResultForLlm: withoutSecrets(toolResult.textResultForLlm) || 'Eşleşme yok.' } } : undefined),
          },
        },
        permissions: {
          onRequest: async (request) => {
            const refused = request.kind === 'hook' ? await authorize(req, request.toolName, request.toolArgs) : 'Bu işlem Orca tarafından onaylanmadı.';
            return refused === undefined ? { kind: 'approve-once' } : { kind: 'reject', feedback: refused };
          },
        },
      } satisfies CreateSessionOptions & ResumeSessionOptions;
      const session = req.resumeRef ? await client.resumeSession(req.resumeRef, options) : await client.createSession(options);
      if (accountId) await session.rpc.account.setActive({ accountId });
      session.on((event) => { events.push(event); wake(); });
      yield { type: 'session', ref: session.sessionId };
      req.signal.throwIfAborted();
      await session.send({ prompt: req.prompt, ...(req.schema && { responseSchema: strictSchema(req.schema) }) });

      const calls = new Map<string, Tool>();
      let answer = '';
      let context: AgentEvent | undefined;
      for (;;) {
        if (req.signal.aborted) {
          await session.abort().catch(() => {});
          req.signal.throwIfAborted();
        }
        const event = events.shift();
        if (!event) {
          await new Promise<void>((resolve) => { wake = resolve; if (events.length || req.signal.aborted) resolve(); });
          continue;
        }
        switch (event.type) {
          case 'assistant.message': {
            const { content, phase } = event.data;
            if (!content.trim()) break;
            const last = phase !== 'commentary';
            if (last) answer = content;
            const shown = req.schema ? commentary(content) : content;
            if (shown && !(req.schema && last && parse(content) !== undefined)) yield { type: 'text', text: shown };
            break;
          }
          case 'tool.execution_start': {
            const { toolCallId, toolName, arguments: args } = event.data;
            if (OWN_SHELL.has(toolName)) break;
            const call = toolsOf(toolName, args)[0]!;
            calls.set(toolCallId, call);
            yield { type: 'tool', ...call };
            break;
          }
          case 'tool.execution_complete': {
            const call = event.data.success && calls.get(event.data.toolCallId);
            if (call) yield { type: 'tool_done', ...call };
            break;
          }
          case 'assistant.usage':
            yield { type: 'usage', inputTokens: event.data.inputTokens ?? 0, outputTokens: event.data.outputTokens ?? 0 };
            break;
          case 'session.usage_info': {
            const { currentTokens, tokenLimit, systemTokens = 0, toolDefinitionsTokens = 0 } = event.data;
            context = {
              type: 'context', windowTokens: tokenLimit, messageTokens: Math.max(0, currentTokens - systemTokens - toolDefinitionsTokens),
              items: [{ kind: 'system', name: 'Sistem talimatı', tokens: systemTokens }, { kind: 'tools', name: 'Temel araçlar', tokens: toolDefinitionsTokens }],
            };
            break;
          }
          case 'session.error': throw toError(event.data);
          case 'session.idle':
            if (!answer) throw new AppError(502, tx('GitHub Copilot yanıt vermeden durdu', 'GitHub Copilot stopped without responding'));
            if (context) yield context;
            yield { type: 'done', text: answer, ...(req.schema && { data: parse(answer) }) };
            return;
        }
      }
    } finally {
      req.signal.removeEventListener('abort', abort);
      await closeCopilot(client);
    }
  },
});

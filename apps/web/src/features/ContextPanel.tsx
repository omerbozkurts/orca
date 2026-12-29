import { useState } from 'react';
import {
  fixedTokens, isTaskOver, MIN_COMPACT_WINDOW, totalTokens, unusedItems, unusedTokens,
  type Agent, type AgentContext, type ContextItem, type ContextPatch, type RunView,
} from '@orca/shared';
import { api } from '../api.ts';
import { act, useAgentContext, useStore } from '../store/workspace.ts';
import { tokens, tr } from '../tr.ts';

const KINDS: ContextItem['kind'][] = ['skill', 'mcp', 'memory', 'tools', 'system'];

const hasOpenTask = (v: RunView, agentId: string) =>
  Object.values(v.tasks).some((t) => t.agentId === agentId && !isTaskOver(t.status));

export function ContextMeter({ context: c }: { context: AgentContext }) {
  const percent = (n: number) => `${Math.min(100, (n / c.windowTokens) * 100)}%`;
  return (
    <div className="relative flex h-2 overflow-hidden rounded-full bg-raised">
      <div className="bg-soft" style={{ width: percent(fixedTokens(c)) }} />
      <div className="bg-assign" style={{ width: percent(c.messageTokens) }} />
      {c.autoCompact && <div className="absolute inset-y-0 w-0.5 bg-revise" style={{ left: percent(c.compactWindow) }} />}
    </div>
  );
}

function Switch({ on, disabled }: { on: boolean; disabled?: boolean }) {
  return (
    <span aria-hidden className={`flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors ${on ? 'bg-deliver' : 'bg-line'} ${disabled ? 'opacity-40' : ''}`}>
      <span className={`size-3 rounded-full bg-ground transition-transform ${on ? 'translate-x-3' : ''}`} />
    </span>
  );
}

function ItemRow({ item, onToggle }: { item: ContextItem; onToggle: () => void }) {
  const label = item.locked ? tr.required : !item.enabled ? tr.off : item.uses > 0 ? tr.used : tr.unused;
  const name = tr.contextNames[item.kind] ?? item.name;
  return (
    <button
      type="button" role="switch" aria-checked={item.enabled} aria-label={`${name}, ${label}`} disabled={item.locked} onClick={onToggle}
      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left enabled:hover:bg-raised disabled:opacity-100"
    >
      <span className={`min-w-0 flex-1 truncate ${item.enabled ? '' : 'text-soft line-through'}`}>{name}</span>
      <span className={`text-xs ${label === tr.used ? 'text-deliver' : label === tr.unused ? 'text-revise' : 'text-soft'}`}>{label}</span>
      <span className="w-14 text-right text-xs text-soft tabular-nums">{tokens(item.tokens)}</span>
      <Switch on={item.enabled} disabled={item.locked} />
    </button>
  );
}

function Toggle({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onChange} className="flex w-full items-start gap-3 text-left">
      <span className="flex-1"><span className="font-semibold">{label}</span><span className="mt-0.5 block text-soft">{hint}</span></span>
      <span className="pt-0.5"><Switch on={on} /></span>
    </button>
  );
}

function WindowSlider({ context, onCommit }: { context: AgentContext; onCommit: (n: number) => void }) {
  // Taslak, dayandığı kayıtlı değer değişince kendiliğinden geçersiz olur.
  const [draft, setDraft] = useState({ base: context.compactWindow, value: context.compactWindow });
  const value = draft.base === context.compactWindow ? draft.value : context.compactWindow;
  const commit = () => { if (value !== context.compactWindow) onCommit(value); };
  return (
    <label className="mt-3 block">
      <span className="flex justify-between text-xs text-soft"><span>{tr.compactWindow}</span><span className="tabular-nums">{tokens(value)}</span></span>
      <input
        type="range" min={MIN_COMPACT_WINDOW} max={context.windowTokens} step={10_000} value={value}
        onChange={(e) => setDraft({ base: context.compactWindow, value: Number(e.target.value) })} onPointerUp={commit} onKeyUp={commit} onBlur={commit}
        className="mt-1 w-full accent-(--revise)"
      />
    </label>
  );
}

export function ContextPanel({ agent, sample }: { agent: Agent; sample: boolean }) {
  const context = useAgentContext(agent.id, agent.context);
  const busy = useStore((s) => hasOpenTask(s.view, agent.id));
  const patch = (p: ContextPatch) => void act(() => api.patchContext(agent.id, p));
  const idle = unusedItems(context);
  // Hiç çalışmamış ajanda her öge "kullanılmıyor" görünür, toplu kapatma yanıltıcı olur.
  const hasRun = context.items.some((i) => i.uses > 0);

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 flex justify-between"><span className="font-semibold tabular-nums" data-testid="context-total">{tr.contextTotal(tokens(totalTokens(context)), tokens(context.windowTokens))}</span></p>
        <ContextMeter context={context} />
        <p className="mt-2 flex justify-between text-xs text-soft">
          <span>{tr.fixedPart(tokens(fixedTokens(context)))}</span><span>{tr.conversation} {tokens(context.messageTokens)}</span>
        </p>
      </div>

      {!busy && context.messageTokens > 0 && (
        <div className="rounded-md bg-raised p-3" data-testid="clear-suggestion">
          <p className="font-semibold">{tr.finished}</p>
          <p className="mt-0.5 text-soft">{tr.finishedHint(tokens(context.messageTokens))}</p>
          <button type="button" className="btn-main mt-3" onClick={() => void act(() => api.clear(agent.id))}>{tr.clear}</button>
        </div>
      )}

      {hasRun && idle.length > 0 && (
        <div>
          <button type="button" className="btn w-full" onClick={() => patch({ items: idle.map((i) => ({ id: i.id, enabled: false })) })}>{tr.disableUnused}</button>
          <p className="mt-1.5 text-center text-xs text-soft">{tr.saves(tokens(unusedTokens(context)))}</p>
        </div>
      )}

      {context.items.length === 0 && <p className="text-soft">{tr.noContext}</p>}
      {KINDS.map((kind) => {
        const items = context.items.filter((i) => i.kind === kind);
        return items.length > 0 && (
          <div key={kind}>
            <h3 className="mb-1 px-2 text-xs text-soft">{tr.contextKind[kind]}</h3>
            {items.map((i) => <ItemRow key={i.id} item={i} onToggle={() => patch({ items: [{ id: i.id, enabled: !i.enabled }] })} />)}
          </div>
        );
      })}

      <div className="space-y-5 border-t border-line pt-5">
        <div>
          <Toggle label={tr.autoCompact} on={context.autoCompact} onChange={() => patch({ autoCompact: !context.autoCompact })}
            hint={context.autoCompact ? tr.autoCompactHint(tokens(context.compactWindow)) : tr.autoCompactOff} />
          {context.autoCompact && <WindowSlider context={context} onCommit={(compactWindow) => patch({ compactWindow })} />}
          {sample && <button type="button" className="btn mt-3" disabled={context.messageTokens === 0} onClick={() => void act(() => api.compact(agent.id))}>{tr.compactNow}</button>}
        </div>
        <Toggle label={tr.autoClear} hint={tr.autoClearHint} on={context.autoClear} onChange={() => patch({ autoClear: !context.autoClear })} />
        <p className="text-xs text-soft">{busy && `${tr.clearBlocked} `}{sample ? tr.effectNoteSample : tr.effectNote}</p>
      </div>
    </div>
  );
}

export function ContextOverview({ projectId, agents }: { projectId: string; agents: Agent[] }) {
  const view = useStore((s) => s.view);
  const select = useStore((s) => s.select);
  const rows = agents.map((agent) => ({ agent, context: view.contexts[agent.id] ?? agent.context }));
  const finished = rows.filter((r) => r.context.messageTokens > 0 && !hasOpenTask(view, r.agent.id));

  return (
    <div className="space-y-5">
      <p className="text-soft">{tr.overviewHint}</p>
      {finished.length > 0 && (
        <div className="rounded-md bg-raised p-3">
          <p>{tr.finishedAgents(finished.length, tokens(finished.reduce((n, r) => n + r.context.messageTokens, 0)))}</p>
          <button type="button" className="btn-main mt-3" onClick={() => void act(() => api.clearFinished(projectId))}>{tr.clearAll}</button>
        </div>
      )}
      <ul className="space-y-1">
        {rows.map(({ agent, context }) => (
          <li key={agent.id}>
            <button type="button" onClick={() => select(agent.id)} className="w-full rounded px-2 py-2 text-left hover:bg-raised">
              <span className="mb-1.5 flex justify-between gap-2"><span className="truncate">{agent.name}</span><span className="text-soft tabular-nums">{tokens(totalTokens(context))}</span></span>
              <ContextMeter context={context} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

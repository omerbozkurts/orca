import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { agentState, locale, type Agent, type Workspace } from '@orca/shared';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { useStore } from '../store/workspace.ts';
import { tokens, tr } from '../tr.ts';
import { AgentSettings } from './AgentSettings.tsx';
import { ContextPanel } from './ContextPanel.tsx';
import { ModelPanel } from './Models.tsx';
import { Tabs, tabPanel } from './Tabs.tsx';

type Tab = keyof typeof tr.tabs;

export function TaskTab({ agent }: { agent: Agent }) {
  const { task, text } = useStore(useShallow((s) => agentState(s.view, agent.id)));
  const usage = useStore((s) => s.view.usage[agent.id]);
  return (
    <div className="space-y-4">
      {!task ? <p className="break-words whitespace-pre-wrap text-soft">{text || tr.noTask}</p> : (
        <>
          <div>
            <p className="text-base font-semibold">{task.title}</p>
            <p className="text-soft">{tr.taskStatus[task.status]}{task.status === 'running' && text && `: ${text}`}</p>
          </div>
          <div><h3 className="text-xs text-soft">{tr.goal}</h3><p className="mt-1">{task.goal}</p></div>
          {task.acceptanceCriteria.length > 0 && (
            <div>
              <h3 className="text-xs text-soft">{tr.criteria}</h3>
              <ul className="mt-1 list-disc space-y-1 pl-4">{task.acceptanceCriteria.map((c) => <li key={c}>{c}</li>)}</ul>
            </div>
          )}
        </>
      )}
      {usage && <div><h3 className="text-xs text-soft">{tr.usage}</h3><p className="mt-1 tabular-nums">{tr.usageValue(tokens(usage.input), tokens(usage.output))}{usage.cost > 0 && `, ${tr.cost(usage.cost)}`}</p></div>}
    </div>
  );
}

/** Görev tanımı, birimi, yapacağı ve yaptığı iş. */
function Record({ agent }: { agent: Agent }) {
  const { data, error } = useQuery({ queryKey: ['record', agent.id], queryFn: () => api.record(agent.id), refetchInterval: 3000, retry: false });
  if (!data) return error && <p className="mt-4 text-danger">{error.message}</p>;
  return (
    <section className="mt-5 border-t border-line pt-4">
      <h3 className="font-semibold">{tr.record}</h3>
      <p className="mt-1 text-xs text-soft">{tr.recordHint}</p>
      <pre className="mt-3 break-words whitespace-pre-wrap font-sans">{data.content.replace(/^<!--.*-->\s*/, '')}</pre>
      <p className="mt-3 text-xs break-all text-soft">{data.path}</p>
    </section>
  );
}

export function ActivityTab({ agent }: { agent: Agent }) {
  const log = useStore((s) => s.view.log);
  const [limit, setLimit] = useState(100);
  const all = log.filter((l) => l.agentId === agent.id).reverse();
  const mine = all.slice(0, limit);
  if (!mine.length) return <p className="text-soft">{tr.noActivity}</p>;
  return (
    <ol className="space-y-2">
      {mine.map((l) => (
        <li key={l.id} className="flex gap-3">
          <time className="text-soft tabular-nums">{new Date(l.ts).toLocaleTimeString(locale())}</time><span>{l.text}</span>
        </li>
      ))}
      {all.length > limit && <li><button type="button" className="btn py-1" onClick={() => setLimit(limit + 500)}>{tr.older(Math.min(500, all.length - limit))}</button></li>}
    </ol>
  );
}

export function AgentPanel({ agent, workspace }: { agent: Agent; workspace: Workspace }) {
  const { agents, project } = workspace;
  const [tab, setTab] = useState<Tab>('model');
  const select = useStore((s) => s.select);
  const chain: Agent[] = [];
  for (let up = agents.find((a) => a.id === agent.managerId); up; up = agents.find((a) => a.id === up!.managerId)) chain.unshift(up);
  return (
    <>
      <div className="flex items-center justify-between px-4 pt-2.5">
        <h2 className="text-base font-semibold">{agent.name}</h2>
        <button type="button" aria-label={tr.close} onClick={() => select(null)} className="p-1 text-soft hover:text-ink"><Icon name="close" /></button>
      </div>
      {chain.length > 0 && (
        <nav aria-label={tr.managers} className="flex flex-wrap items-center gap-1 px-4 text-xs text-soft">
          {chain.map((a) => (
            <span key={a.id} className="flex items-center gap-1"><button type="button" onClick={() => select(a.id)} className="hover:text-ink hover:underline">{a.name}</button><Icon name="chevron" size={10} /></span>
          ))}
          <span>{agent.name}</span>
        </nav>
      )}
      <Tabs id="ajan" label={tr.agentTabs} items={(Object.keys(tr.tabs) as Tab[]).map((id) => ({ id, label: tr.tabs[id] }))} value={tab} onChange={setTab}
        className="mt-3 flex justify-between border-b border-line px-4" item={(on) => `-mb-px border-b-2 pb-2 ${on ? 'border-accent font-semibold' : 'border-transparent text-soft hover:text-ink'}`} />
      <div {...tabPanel('ajan', tab)} className="p-4">
        {tab === 'model' ? <ModelPanel agent={agent} agents={agents} /> : tab === 'settings' ? <AgentSettings agent={agent} workspace={workspace} /> : tab === 'task' ? <><TaskTab agent={agent} /><Record agent={agent} /></> : tab === 'activity' ? <ActivityTab agent={agent} /> : <ContextPanel agent={agent} sample={project.sample} />}
      </div>
    </>
  );
}

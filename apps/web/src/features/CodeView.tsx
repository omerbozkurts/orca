import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useMemo, useState } from 'react';
import type { Agent } from '@orca/shared';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { live, useStore } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import type { Target } from './CodeEditor.tsx';
import { fileStatuses, markColor } from './file-status.ts';
import { outline } from './outline.ts';

const CodeEditor = lazy(() => import('./CodeEditor.tsx'));
const NONE = { open: [], active: null };
const nameOf = (path: string) => path.split('/').at(-1)!;

function OpenFile({ projectId, path, agents }: { projectId: string; path: string; agents: Agent[] }) {
  const { data, error } = useQuery({ queryKey: ['file', projectId, path], queryFn: () => api.file(projectId, path) });
  const status = useStore((s) => s.view.aiFiles[path]);
  const [target, setTarget] = useState<Target | null>(null);
  const content = data?.content ?? null;
  const symbols = useMemo(() => (content ? outline(content, nameOf(path)) : []), [content, path]);
  const agent = agents.find((a) => a.id === status)?.name;
  const note = error?.message ?? (data?.reason === 'binary' ? tr.binary : data?.reason === 'large' ? tr.large : null);
  if (note) return <p className="p-6 text-soft">{note}</p>;
  if (content === null) return null;
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_200px] max-md:grid-cols-1 max-md:[&>section]:hidden">
      <div className="flex min-h-0 min-w-0 flex-col">
        <p className="flex justify-between gap-3 px-3 py-1.5 text-xs text-soft">
          <span className="truncate">{path.split('/').join(' / ')}</span>
          {agent && <span className="shrink-0 text-revise">{tr.aiHint(agent)}</span>}
        </p>
        <div className="min-h-0 flex-1"><Suspense><CodeEditor path={path} content={content} target={target} /></Suspense></div>
      </div>
      <section aria-label={tr.outline} className="min-h-0 overflow-y-auto border-l border-line p-2">
        <h2 className="px-2 py-1 text-xs text-soft">{tr.outline}</h2>
        {symbols.length === 0 && <p className="px-2 text-soft">{tr.noOutline}</p>}
        <ul>
          {symbols.map((s) => (
            <li key={`${s.line}`}>
              <button type="button" title={`${tr.symbols[s.kind] ?? s.kind} ${s.name}`} onClick={() => setTarget({ line: s.line })}
                style={{ paddingLeft: 8 + s.depth * 12 }} className="flex w-full gap-2 rounded py-1 pr-2 text-left hover:bg-raised">
                <span className="min-w-0 flex-1 truncate">{s.name}</span><span className="text-xs text-soft">{tr.symbols[s.kind] ?? s.kind}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function CodeView({ projectId, agents }: { projectId: string; agents: Agent[] }) {
  const { open, active } = useStore((s) => s.code[projectId]) ?? NONE;
  const view = useStore((s) => s.view);
  const files = useStore((s) => s.files);
  const { openFile, closeFile } = live.getState();
  const statuses = useMemo(() => fileStatuses(view, files), [view, files]);
  if (!active) return <p className="flex h-full items-center justify-center text-soft">{tr.codeEmpty}</p>;
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 overflow-x-auto border-b border-line">
        {open.map((path) => {
          const status = statuses.get(path);
          return (
            <span key={path} className={`flex shrink-0 items-center border-r border-line ${path === active ? 'bg-ground' : ''}`}>
              <button type="button" title={path} aria-current={path === active || undefined} onClick={() => openFile(projectId, path)}
                className={`py-1.5 pl-3 ${status ? markColor[status.mark] : path === active ? '' : 'text-soft'}`}>{nameOf(path)}</button>
              <button type="button" aria-label={tr.closeFile(nameOf(path))} onClick={() => closeFile(projectId, path)} className="px-2 text-soft hover:text-ink"><Icon name="close" size={12} /></button>
            </span>
          );
        })}
      </div>
      <OpenFile key={active} projectId={projectId} path={active} agents={agents} />
    </div>
  );
}

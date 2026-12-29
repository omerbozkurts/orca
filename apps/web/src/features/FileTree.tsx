import { useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import type { Agent, FileEntry } from '@orca/shared';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { useStore } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import { fileStatuses, markColor, type FileStatus } from './file-status.ts';

interface TreeProps {
  projectId: string;
  agents: Agent[];
  statuses: Map<string, FileStatus>;
  expanded: Record<string, boolean>;
  toggle: (path: string, open: boolean) => void;
}

function Row({ entry, depth, ...tree }: TreeProps & { entry: FileEntry; depth: number }) {
  const status = tree.statuses.get(entry.path);
  const openFile = useStore((s) => s.openFile);
  const viewed = useStore((s) => s.tab === 'code' && s.code[tree.projectId]?.active === entry.path);
  // Ajanların dokunduğu klasörler, kullanıcı kapatmadıkça açık durur.
  const open = entry.dir && (tree.expanded[entry.path] ?? (status?.mark === 'active' || status?.mark === 'ai'));
  const agent = tree.agents.find((a) => a.id === status?.agentId)?.name;
  const hint = !status || !agent ? undefined : status.mark === 'active' ? tr.activeHint(agent) : tr.aiHint(agent);

  return (
    <li>
      <button
        type="button"
        title={hint ?? entry.path}
        data-path={entry.path}
        data-mark={status?.mark}
        aria-expanded={entry.dir ? open : undefined}
        aria-current={viewed || undefined}
        onClick={() => (entry.dir ? tree.toggle(entry.path, !open) : openFile(tree.projectId, entry.path))}
        style={{ paddingLeft: 6 + depth * 14 }}
        className={`flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left transition-colors ${viewed ? 'bg-ink/8' : 'hover:bg-ink/5'} ${
          status && !entry.dir ? markColor[status.mark] : entry.ignored ? 'text-soft' : ''}`}
      >
        <span className={`transition-transform ${entry.dir ? '' : 'invisible'} ${open ? 'rotate-90' : ''}`}><Icon name="chevron" size={12} /></span>
        <span className={entry.dir ? 'text-soft' : ''}><Icon name={entry.dir ? 'folder' : 'file'} size={14} /></span>
        <span className="min-w-0 flex-1 truncate">{entry.name}</span>
        {status && !(entry.dir && open) && <span className={`shrink-0 text-xs ${status.mark === 'active' ? markColor.active : 'text-soft'}`}>{status.mark === 'active' ? <><Icon name="working" size={14} /><span className="sr-only">{tr.mark.active}</span></> : tr.mark[status.mark]}</span>}
      </button>
      {open && <Folder path={entry.path} depth={depth + 1} {...tree} />}
    </li>
  );
}

function Folder({ path, depth, ...tree }: TreeProps & { path: string; depth: number }) {
  const { data, error } = useQuery({ queryKey: ['files', tree.projectId, path], queryFn: () => api.files(tree.projectId, path) });
  const note = error ? error.message : data?.length === 0 ? tr.emptyFolder : null;
  if (note) return <p className="py-1 text-soft" style={{ paddingLeft: 26 + depth * 14 }}>{note}</p>;
  return <ul>{data?.map((entry) => <Row key={entry.path} entry={entry} depth={depth} {...tree} />)}</ul>;
}

/** `children` sütunun altında, sol alt köşede durur. */
export function FileTree({ projectId, agents, open, children }: { projectId: string; agents: Agent[]; open: boolean; children: ReactNode }) {
  const view = useStore((s) => s.view);
  const files = useStore((s) => s.files);
  const statuses = useMemo(() => fileStatuses(view, files), [view, files]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  return (
    <nav aria-label={tr.files} className={`flex min-h-0 flex-col bg-frame max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-30 max-lg:w-64 ${open ? '' : 'max-lg:hidden'}`}>
      <h2 className="px-4 pt-2 pb-1 text-xs text-soft">{tr.files}</h2>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" data-testid="file-tree">
        <Folder path="" depth={0} projectId={projectId} agents={agents} statuses={statuses} expanded={expanded}
          toggle={(path, open) => setExpanded((e) => ({ ...e, [path]: open }))} />
      </div>
      {children}
    </nav>
  );
}

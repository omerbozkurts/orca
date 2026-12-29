import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { Project } from '@orca/shared';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { Logo } from '../Logo.tsx';
import { tr } from '../tr.ts';

export function ProjectPicker({ projects, onOpen }: { projects: Project[]; onOpen: (project: Project) => void }) {
  const [path, setPath] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { data, error: listError } = useQuery({ queryKey: ['dirs', path], queryFn: () => api.directories(path), staleTime: 0, retry: false, placeholderData: (old) => old });

  const go = (next: string) => {
    setPath(next);
    setTyped(next);
    setError(null);
  };
  const open = async (target: string) => {
    try {
      onOpen(await api.openProject(target));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (typed.trim()) void open(typed.trim());
  };
  const row = 'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-raised';

  return (
    <main className="overflow-y-auto border-line bg-surface max-lg:border-t lg:mx-2 lg:mb-2 lg:rounded-xl lg:border">
      <div className="mx-auto grid max-w-4xl gap-10 px-8 py-12 max-md:px-4 max-md:py-6 md:grid-cols-[2fr_3fr]">
        <div className="flex md:col-span-2 items-center gap-5"><Logo size={88} /><div><h1 className="text-2xl font-semibold text-balance">{tr.pickTitle}</h1><p className="mt-1 text-soft">{tr.pickHint}</p></div></div>
        <section aria-label={tr.recent}>
          <h2 className="mb-2 font-semibold">{tr.recent}</h2>
          {projects.length === 0 && <p className="text-soft">{tr.noRecent}</p>}
          <ul>
            {projects.map((p) => (
              <li key={p.id}>
                <button type="button" title={p.path} className={`${row} items-start`} onClick={() => void open(p.path)}>
                  <span className="pt-0.5"><Icon name="folder" /></span>
                  <span className="min-w-0"><span className="block truncate font-medium">{p.name}</span><span className="block truncate text-xs text-soft">{p.sample ? tr.sampleProject : p.path}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section aria-label={tr.folderPath}>
          <form onSubmit={submit} className="flex gap-2">
            <input className="field flex-1" aria-label={tr.folderPath} placeholder={tr.folderPlaceholder} value={typed} onChange={(e) => setTyped(e.target.value)} />
            <button className="btn-main" disabled={!typed.trim()}>{tr.openFolder}</button>
          </form>
          {(error ?? listError) && <p role="alert" className="mt-2 text-danger">{error ?? listError?.message}</p>}
          <ul className="mt-3 h-96 overflow-y-auto rounded-lg border border-line p-1">
            {path && (
              <li><button type="button" className={`${row} text-soft`} onClick={() => go(data?.parent ?? '')}><Icon name="up" />{data?.parent ? tr.up : tr.places}</button></li>
            )}
            {data?.dirs.map((d) => (
              <li key={d.path}><button type="button" className={row} onClick={() => go(d.path)}><Icon name="folder" /><span className="truncate">{d.name}</span></button></li>
            ))}
            {data?.dirs.length === 0 && <li className="px-2 py-1.5 text-soft">{tr.noFolders}</li>}
          </ul>
        </section>
      </div>
    </main>
  );
}

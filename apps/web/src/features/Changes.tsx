import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { isRunOver } from '@orca/shared';
import { api } from '../api.ts';
import { useStore } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import { Quality } from './Quality.tsx';
import { splitPatch } from './patch.ts';

const lineColor: Record<string, string> = { '+': 'bg-deliver/15 text-deliver', '-': 'bg-danger/15 text-danger', '@': 'text-assign' };

/** Onaydan önce incelenen değişiklikler. */
export function Changes() {
  const run = useStore((s) => s.view.run);
  const quality = useStore((s) => s.view.quality);
  // Her düzeltme yeni bir onay isteği doğurur, eski fark önbellekten gösterilmez.
  const approval = useStore((s) => s.view.approvals[0]?.approvalId);
  const { data, error } = useQuery({ queryKey: ['diff', run?.id, run?.status, approval], queryFn: () => api.diff(run!.id), enabled: !!run });
  const patches = useMemo(() => splitPatch(data?.patch ?? ''), [data]);
  if (!data?.files.length) {
    return <p className="flex h-full items-center justify-center text-soft">{error?.message ?? (run && isRunOver(run.status) ? tr.changesClosed : tr.changesEmpty)}</p>;
  }
  return (
    <div className="h-full space-y-4 overflow-y-auto p-4" data-testid="changes">
      {quality && <Quality report={quality} />}
      {data.truncated && <p className="text-revise">{tr.diffCut}</p>}
      {data.files.map((f, i) => (
        <section key={f.path} aria-label={f.path} className="overflow-hidden rounded-lg border border-line">
          <h3 className="flex gap-3 border-b border-line bg-ground px-3 py-1.5">
            <span className="min-w-0 flex-1 truncate font-semibold">{f.path}</span>
            <span className="text-deliver tabular-nums">+{f.added}</span><span className="text-danger tabular-nums">-{f.removed}</span>
          </h3>
          <pre className="overflow-x-auto py-1 font-mono text-xs leading-5">
            <code className="block w-max min-w-full">
              {patches[i]?.map((line, n) => <span key={n} className={`block px-3 ${lineColor[line[0] ?? ''] ?? 'text-soft'}`}>{line || ' '}</span>)}
            </code>
          </pre>
        </section>
      ))}
    </div>
  );
}

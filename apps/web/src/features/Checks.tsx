import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { Checks, ProjectChecks } from '@orca/shared';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { tr } from '../tr.ts';
import { Dialog } from './Dialog.tsx';

function Form({ projectId, data, onClose }: { projectId: string; data: ProjectChecks; onClose: () => void }) {
  const client = useQueryClient();
  const [value, setValue] = useState<Checks>(data.saved ?? data.detected);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { commands } = value;
  const edit = (i: number, patch: Partial<Checks['commands'][number]>) => setValue({ ...value, commands: commands.map((c, n) => (n === i ? { ...c, ...patch } : c)) });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.saveChecks(projectId, value);
      await client.invalidateQueries({ queryKey: ['checks', projectId] });
      onClose();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      <p className="text-soft">{data.saved ? tr.checksSaved : data.detected.commands.length ? tr.checksDetected : tr.checksNone}</p>
      <label className="block space-y-1">
        <span className="font-semibold">{tr.checksSetup}</span>
        <input className="field w-full font-mono" maxLength={500} placeholder={tr.checksSetupHint} value={value.setup} onChange={(e) => setValue({ ...value, setup: e.target.value })} />
      </label>
      {value.setup.trim() && (
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={value.prepareTasks ?? false} onChange={(e) => setValue({ ...value, prepareTasks: e.target.checked })} />
          <span>{tr.prepareTasks}<span className="block text-xs text-soft">{tr.prepareTasksHint}</span></span>
        </label>
      )}
      <fieldset className="space-y-2">
        <legend className="mb-1 font-semibold">{tr.checksCommands}</legend>
        {commands.map((c, i) => (
          <div key={i} className="flex gap-2">
            <input className="field w-36" required maxLength={60} aria-label={tr.checkName(i + 1)} placeholder={tr.name} value={c.name} onChange={(e) => edit(i, { name: e.target.value })} />
            <input className="field min-w-0 flex-1 font-mono" required maxLength={500} aria-label={tr.checkCommand(i + 1)} placeholder="npm test" value={c.command} onChange={(e) => edit(i, { command: e.target.value })} />
            <button type="button" className="px-1.5 text-soft hover:text-ink" aria-label={tr.removeCheck(i + 1)} onClick={() => setValue({ ...value, commands: commands.filter((_, n) => n !== i) })}><Icon name="close" size={14} /></button>
          </div>
        ))}
        <div className="flex gap-2">
          <button type="button" className="btn" disabled={commands.length >= 10} onClick={() => setValue({ ...value, commands: [...commands, { name: '', command: '' }] })}>{tr.addCheck}</button>
          {data.saved && data.detected.commands.length > 0 && <button type="button" className="btn" onClick={() => setValue(data.detected)}>{tr.useDetected}</button>}
        </div>
      </fieldset>
      <p className="text-xs text-soft">{tr.checksRisk}</p>
      {failure && <p role="alert" className="text-danger">{failure}</p>}
      <div className="flex justify-end"><button className="btn-main" disabled={busy}>{tr.saveChecks}</button></div>
    </form>
  );
}

/** Projenin kalite komutlarını gösteren ve onaylatan pencereyi açar. */
export function ChecksButton({ projectId, label, className = 'btn' }: { projectId: string; label: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{label}</button>
      {open && <ChecksDialog projectId={projectId} onClose={() => setOpen(false)} />}
    </>
  );
}

function ChecksDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { data, error } = useQuery({ queryKey: ['checks', projectId], queryFn: () => api.checks(projectId), gcTime: 0 });
  return (
    <Dialog title={tr.checks} onClose={onClose}>
      {data ? <Form projectId={projectId} data={data} onClose={onClose} /> : <p className="text-soft">{error?.message ?? tr.checksLoading}</p>}
    </Dialog>
  );
}

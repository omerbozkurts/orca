import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { LaunchState } from '@orca/shared';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { act } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import { Dialog } from './Dialog.tsx';

/** Çıktının sonu. Yeni satır geldikçe en alta kayar. */
function Output({ text }: { text: string }) {
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); }, [text]);
  return <pre ref={box} tabIndex={0} aria-label={tr.launchOutput} className="max-h-72 overflow-auto rounded-md border border-line bg-raised p-3 font-mono text-xs whitespace-pre-wrap">{text || tr.noOutput}</pre>;
}

function LaunchForm({ data, onStart }: { data: LaunchState; onStart: (command: string) => Promise<void> }) {
  const [command, setCommand] = useState(data.saved ?? data.detected);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onStart(command.trim());
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      <p className="text-soft">{data.saved ? tr.launchSaved : data.detected ? tr.launchDetected : data.page ? tr.launchPage : tr.launchNone}</p>
      <label className="block space-y-1">
        <span className="font-semibold">{tr.launchCommand}</span>
        <input className="field w-full font-mono" maxLength={500} required={!data.page} placeholder={data.page ? '' : 'npm run dev'} value={command} onChange={(e) => setCommand(e.target.value)} />
      </label>
      {data.setup && command.trim() && <p>{tr.launchSetup} <code className="font-mono">{data.setup}</code></p>}
      <p className="text-xs text-soft">{tr.launchRisk}</p>
      {failure && <p role="alert" className="text-danger">{failure}</p>}
      <div className="flex justify-end gap-2">
        {data.saved && data.detected && data.detected !== command && <button type="button" className="btn" onClick={() => setCommand(data.detected)}>{tr.useDetectedCommand}</button>}
        <button className="btn-main" disabled={busy}>{tr.launch}</button>
      </div>
    </form>
  );
}

/** Projeyi çalıştırır, durdurur ve açılan sayfaya götürür. */
export function LaunchControls({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const queryKey = ['launch', projectId];
  const { data } = useQuery({ queryKey, queryFn: () => api.launch(projectId), staleTime: 0, refetchInterval: (q) => (q.state.data?.running ? 1000 : 10_000) });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const update = async (request: Promise<LaunchState>) => {
    const next = await request;
    // Önceden yola çıkmış yoklama eski durumu geri getirmesin.
    await client.cancelQueries({ queryKey });
    client.setQueryData(queryKey, next);
  };
  const once = (request: () => Promise<LaunchState>) => {
    setBusy(true);
    void act(() => update(request())).finally(() => setBusy(false));
  };
  const { running, saved, detected, page, url, exitCode } = data;
  const runnable = !!(saved || detected || page);
  const show = () => { void client.invalidateQueries({ queryKey }); setOpen(true); };
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1 px-3 py-2" data-testid="launch">
      {running ? (
        <>
          {url ? <a className="btn-main flex flex-1 items-center justify-center" href={url} target="_blank" rel="noreferrer">{tr.openSite}</a>
            : <span className="flex-1 px-1 text-assign">{tr.launchRunning}</span>}
          <button type="button" className="btn" disabled={busy} aria-label={tr.launchStop} title={tr.launchStop} onClick={() => once(() => api.stopLaunch(projectId))}>{tr.stop}</button>
        </>
      ) : (
        <>
          {exitCode !== null && <button type="button" className={`w-full px-1 text-left text-xs hover:underline ${exitCode ? 'text-danger' : 'text-deliver'}`} onClick={show}>{exitCode ? tr.launchFailed : tr.launchEnded}</button>}
          <button type="button" className={`${runnable ? 'btn-main' : 'btn'} flex flex-1 items-center justify-center gap-1.5`} disabled={busy} title={tr.launchHint}
            onClick={() => (saved || page ? once(() => api.startLaunch(projectId, saved ?? '')) : show())}><Icon name="play" size={14} />{tr.launch}</button>
        </>
      )}
      <button type="button" className="icon-btn" aria-label={tr.launchDetails} title={tr.launchDetails} onClick={show}><Icon name="text" /></button>
      {open && (
        <Dialog title={tr.launchTitle} onClose={() => setOpen(false)}>
          <div className="space-y-4">
            {running ? <p className="text-soft">{tr.launchLive}</p>
              : <LaunchForm data={data} onStart={async (command) => { await update(api.startLaunch(projectId, command)); setOpen(false); }} />}
            {(running || data.output) && <Output text={data.output} />}
          </div>
        </Dialog>
      )}
    </div>
  );
}

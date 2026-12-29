import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { isSubscription, OPENROUTER_LOGIN, tierModels, type ApiFormat, type Connection, type CreateConnectionInput, type ModelOption, type Tier } from '@orca/shared';
import { api, ApiError } from '../api.ts';
import { Icon } from '../icons.tsx';
import { tr } from '../tr.ts';
import { useConnections, useModels } from './Models.tsx';

interface Preset { label: string; provider: CreateConnectionInput['provider']; baseUrl?: string; custom?: boolean; keyless?: boolean; login?: string }
const service = (label: string, baseUrl: string): Preset => ({ label, provider: 'compatible', baseUrl });
const groups: [string, Preset[]][] = [
  [tr.presetServices, [
    service('EVREN', 'https://evren-llmapi.ssyz.org.tr/v1'),
    { label: 'Anthropic API', provider: 'anthropic' },
    { label: 'OpenAI API', provider: 'openai' },
    { label: 'Gemini API', provider: 'gemini' },
    { ...service('OpenRouter', 'https://openrouter.ai/api/v1'), login: OPENROUTER_LOGIN },
    service('Groq', 'https://api.groq.com/openai/v1'),
    service('DeepSeek', 'https://api.deepseek.com/v1'),
    service('Mistral', 'https://api.mistral.ai/v1'),
    service('Together', 'https://api.together.ai/v1'),
    service('xAI', 'https://api.x.ai/v1'),
    service('Fireworks', 'https://api.fireworks.ai/inference/v1'),
    service('Cerebras', 'https://api.cerebras.ai/v1'),
    service('NVIDIA', 'https://integrate.api.nvidia.com/v1'),
    service('Hugging Face', 'https://router.huggingface.co/v1'),
  ]],
  [tr.presetLocal, [
    { ...service('Ollama', 'http://localhost:11434/v1'), keyless: true },
    { ...service('LM Studio', 'http://localhost:1234/v1'), keyless: true },
  ]],
  [tr.presetOther, [{ label: tr.customApi, provider: 'compatible', baseUrl: '', custom: true, keyless: true }]],
];
const presets = groups.flatMap(([, list]) => list);

/** Seçilen modele kısa bir istek gönderir. */
function ModelTest({ connection: c, models }: { connection: Connection; models: ModelOption[] }) {
  const [model, setModel] = useState(models[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const { ms, tools } = await api.testModel(c.id, model.trim());
      setResult({ ok: tools, text: tools ? tr.testOk(ms) : tr.testNoTools(ms) });
    } catch (error) {
      setResult({ ok: false, text: error instanceof Error ? error.message : String(error) });
    }
    setBusy(false);
  };
  return (
    <form onSubmit={(e) => void run(e)} className="mt-2 space-y-1.5">
      <div className="flex gap-1.5">
        {models.length > 0
          ? <select className="field flex-1" aria-label={`${c.label}: ${tr.testModel}`} value={model} onChange={(e) => setModel(e.target.value)}>{models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
          : <input className="field flex-1" required aria-label={`${c.label}: ${tr.testModel}`} placeholder={tr.typeModel} value={model} onChange={(e) => setModel(e.target.value)} />}
        <button className="btn" disabled={busy}>{busy ? tr.testing : tr.test}</button>
      </div>
      <p role="status" className={`text-xs ${result ? (result.ok ? 'text-deliver' : 'text-revise') : 'text-soft'}`}>{result?.text ?? tr.testHint}</p>
    </form>
  );
}

type PriceRow = { model: string; input: string; output: string };
/** Seviyelere karşılık gelen modeller ve kullanıcının girdiği fiyatlar. */
function Mapping({ connection: c, models, onDone }: { connection: Connection; models: ModelOption[]; onDone: () => void }) {
  const client = useQueryClient();
  const defaults = tierModels({ ...c, tiers: {} });
  const [tiers, setTiers] = useState(c.tiers);
  const [prices, setPrices] = useState<PriceRow[]>(Object.entries(c.prices).map(([model, p]) => ({ model, input: String(p.input), output: String(p.output) })));
  const [error, setError] = useState<string | null>(null);
  const list = `modeller-${c.id}`;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.updateConnection(c.id, {
        tiers: Object.fromEntries(Object.entries(tiers).map(([t, m]) => [t, m.trim()]).filter(([, m]) => m)),
        prices: Object.fromEntries(prices.map((p) => [p.model.trim(), { input: Number(p.input), output: Number(p.output) }])),
      });
      await client.invalidateQueries({ queryKey: ['connections'] });
      onDone();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  return (
    <form onSubmit={(e) => void save(e)} className="mt-2 space-y-2 rounded-md bg-frame p-3">
      <datalist id={list}>{models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</datalist>
      <p className="text-xs text-soft">{tr.tiersHint}</p>
      {(Object.keys(tr.tier) as Tier[]).map((t) => (
        <label key={t} className="grid grid-cols-[72px_1fr] items-center gap-2">{tr.tier[t]}
          <input className="field" list={list} maxLength={200} placeholder={defaults[t] ?? tr.agentsOwn} value={tiers[t] ?? ''} onChange={(e) => setTiers({ ...tiers, [t]: e.target.value })} />
        </label>
      ))}
      {!isSubscription(c.provider) && (
        <>
          <p className="pt-1 text-xs text-soft">{tr.pricesHint}</p>
          {prices.map((p, i) => {
            const change = (next: Partial<PriceRow>) => setPrices(prices.map((x, k) => (k === i ? { ...x, ...next } : x)));
            const amount = { className: 'field w-20', type: 'number', min: 0, max: 10_000, step: 'any', required: true } as const;
            return (
              <div key={i} className="flex gap-1.5">
                <input className="field min-w-0 flex-1" list={list} required maxLength={200} aria-label={tr.priceModel(i + 1)} placeholder={tr.typeModel} value={p.model} onChange={(e) => change({ model: e.target.value })} />
                <input {...amount} aria-label={tr.priceInput(i + 1)} placeholder={tr.input} value={p.input} onChange={(e) => change({ input: e.target.value })} />
                <input {...amount} aria-label={tr.priceOutput(i + 1)} placeholder={tr.output} value={p.output} onChange={(e) => change({ output: e.target.value })} />
                <button type="button" aria-label={tr.removePrice(i + 1)} onClick={() => setPrices(prices.filter((_, k) => k !== i))} className="px-1 text-soft hover:text-danger"><Icon name="close" size={14} /></button>
              </div>
            );
          })}
          <button type="button" className="block text-xs text-soft underline hover:text-ink" onClick={() => setPrices([...prices, { model: '', input: '', output: '' }])}>{tr.addPrice}</button>
        </>
      )}
      {error && <p role="alert" className="text-danger">{error}</p>}
      <button className="btn">{tr.save}</button>
    </form>
  );
}

/** Giriş sağlayıcının kendi sayfasında yapılır. Pencere kapatılıp açılsa da süren giriş kaldığı yerden görünür. */
function SignIn({ id, label, hint, onDone }: { id: string; label: string; hint: string; onDone: () => void }) {
  const client = useQueryClient();
  const queryKey = ['login', id];
  const { data } = useQuery({ queryKey, queryFn: () => api.login(id), refetchInterval: (q) => (q.state.data?.state === 'waiting' ? 1500 : false) });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const waiting = data?.state === 'waiting';
  const waited = useRef(false);
  useEffect(() => {
    if (waited.current && data?.state === 'done') onDone();
    waited.current = waiting;
  }, [data?.state, waiting, onDone]);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
  };
  const start = () => run(async () => {
    const status = await api.startLogin(id);
    client.setQueryData(queryKey, status);
    window.open(status.url, '_blank', 'noopener');
  });
  const cancel = () => run(async () => {
    await api.cancelLogin(id);
    await client.invalidateQueries({ queryKey });
  });
  const problem = failure ?? data?.error;
  return (
    <div className="mt-2 space-y-2 rounded-md bg-frame p-3">
      <p role="status">{busy && !waiting ? tr.signInOpening : waiting ? tr.signInWaiting : hint}</p>
      {problem && !busy && <p role="alert" className="text-danger">{problem}</p>}
      {waiting
        ? <div className="flex items-center gap-3">
          <a href={data.url} target="_blank" rel="noopener noreferrer" className="underline">{tr.signInPage}</a>
          <button type="button" className="btn" disabled={busy} onClick={() => void cancel()}>{tr.signInCancel}</button>
        </div>
        : <button type="button" className="btn btn-main" aria-label={`${label}: ${tr.signIn}`} disabled={busy} onClick={() => void start()}>{tr.signIn}</button>}
    </div>
  );
}

function Row({ connection: c }: { connection: Connection }) {
  const client = useQueryClient();
  const { data, error, isFetching, refetch } = useModels(c.id);
  const [failure, setFailure] = useState<string | null>(null);
  const remove = async () => {
    try {
      await api.removeConnection(c.id);
      await client.invalidateQueries({ queryKey: ['connections'] });
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
    }
  };
  const recheck = useCallback(() => void refetch(), [refetch]);
  const [testing, setTesting] = useState(false);
  const [mapping, setMapping] = useState(false);
  const problem = failure ?? error?.message;
  const hint = tr.signInHint[c.provider];
  return (
    <li className="py-2">
      <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{c.label}</p>
        {c.baseUrl && <p className="truncate text-xs text-soft">{c.baseUrl}</p>}
        <p className={`text-xs ${problem ? 'text-danger' : data && !isFetching ? 'text-deliver' : 'text-soft'}`}>
          {isFetching ? tr.checking : problem ?? (data && tr.connected(data.length))}
        </p>
      </div>
      {data && !c.builtin && <button type="button" aria-expanded={testing} aria-label={`${c.label}: ${tr.test}`} onClick={() => setTesting(!testing)} className="px-1.5 text-xs text-soft underline hover:text-ink">{tr.test}</button>}
      {data && <button type="button" aria-expanded={mapping} aria-label={`${c.label}: ${tr.tiers}`} onClick={() => setMapping(!mapping)} className="px-1.5 text-xs text-soft underline hover:text-ink">{tr.tiers}</button>}
      <button type="button" aria-label={`${c.label}: ${tr.recheck}`} title={tr.recheck} disabled={isFetching} onClick={() => { setFailure(null); void refetch(); }} className="p-1.5 text-soft hover:text-ink"><Icon name="refresh" /></button>
      {!c.builtin && <button type="button" aria-label={tr.remove(c.label)} title={tr.remove(c.label)} onClick={() => void remove()} className="p-1.5 text-soft hover:text-danger"><Icon name="close" /></button>}
      </div>
      {hint && error instanceof ApiError && error.code === 'login' && <SignIn id={c.id} label={c.label} hint={hint} onDone={recheck} />}
      {testing && data && <ModelTest connection={c} models={data} />}
      {mapping && data && <Mapping connection={c} models={data} onDone={() => setMapping(false)} />}
    </li>
  );
}

function AddForm() {
  const client = useQueryClient();
  const [index, setIndex] = useState(0);
  const preset = presets[index]!;
  const [label, setLabel] = useState(preset.label);
  const [baseUrl, setBaseUrl] = useState(preset.baseUrl ?? '');
  const [apiKey, setApiKey] = useState('');
  const [format, setFormat] = useState<ApiFormat>('openai');
  const [keyHeader, setKeyHeader] = useState('');
  const [headers, setHeaders] = useState<{ name: string; value: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const compatible = preset.provider === 'compatible';

  const choose = (i: number) => {
    setIndex(i);
    setLabel(presets[i]!.label);
    setBaseUrl(presets[i]!.baseUrl ?? '');
    setApiKey('');
    setFormat('openai');
    setKeyHeader('');
    setHeaders([]);
    setError(null);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.addConnection({ provider: preset.provider, label, ...(compatible && { baseUrl }), ...(apiKey && { apiKey }),
        ...(preset.custom && {
          format, ...(keyHeader.trim() && { keyHeader }),
          headers: Object.fromEntries(headers.filter((h) => h.name.trim()).map((h) => [h.name.trim(), h.value])),
        }),
      });
      await client.invalidateQueries({ queryKey: ['connections'] });
      choose(index);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
    setBusy(false);
  };

  const signedIn = useCallback(() => void client.invalidateQueries({ queryKey: ['connections'] }), [client]);

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 border-t border-line pt-4">
      <h3 className="font-semibold">{tr.addConnection}</h3>
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1">{tr.provider}
          <select className="field" value={index} onChange={(e) => choose(Number(e.target.value))}>
            {groups.map(([name, list]) => (
              <optgroup key={name} label={name}>{list.map((p) => <option key={p.label} value={presets.indexOf(p)}>{p.label}</option>)}</optgroup>
            ))}
          </select>
        </label>
        <label className="grid gap-1">{tr.name}<input className="field" required maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} /></label>
      </div>
      {preset.login && (
        <>
          <SignIn id={preset.login} label={preset.label} hint={tr.signInOpenRouter} onDone={signedIn} />
          <p className="text-soft">{tr.signInOrKey}</p>
        </>
      )}
      {preset.custom && (
        <label className="grid gap-1">{tr.apiFormat}
          <select className="field" value={format} onChange={(e) => setFormat(e.target.value as ApiFormat)}>
            {(Object.keys(tr.formats) as ApiFormat[]).map((f) => <option key={f} value={f}>{tr.formats[f]}</option>)}
          </select>
        </label>
      )}
      {compatible && <label className="grid gap-1">{tr.address}<input className="field" type="url" required placeholder="https://ornek.com/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} /></label>}
      <label className="grid gap-1">
        <span>{tr.apiKey}{preset.keyless && <span className="text-soft"> ({tr.optional})</span>}</span>
        <input className="field" type="password" autoComplete="off" required={!preset.keyless} value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
      </label>
      {preset.custom && (
        <>
          <label className="grid gap-1">
            <span>{tr.keyHeader} <span className="text-soft">({tr.optional})</span></span>
            <input className="field" placeholder={tr.keyHeaderHint[format]} value={keyHeader} onChange={(e) => setKeyHeader(e.target.value)} />
          </label>
          {headers.map((h, i) => {
            const change = (next: Partial<typeof h>) => setHeaders(headers.map((x, k) => (k === i ? { ...x, ...next } : x)));
            return (
              <div key={i} className="flex gap-1.5">
                <input className="field flex-1" required aria-label={tr.headerName(i + 1)} placeholder={tr.headerNameHint} value={h.name} onChange={(e) => change({ name: e.target.value })} />
                <input className="field flex-1" required type="password" autoComplete="off" aria-label={tr.headerValue(i + 1)} placeholder={tr.headerValueHint} value={h.value} onChange={(e) => change({ value: e.target.value })} />
                <button type="button" aria-label={tr.removeHeader(i + 1)} onClick={() => setHeaders(headers.filter((_, k) => k !== i))} className="px-1.5 text-soft hover:text-danger"><Icon name="close" size={14} /></button>
              </div>
            );
          })}
          <button type="button" className="text-xs text-soft underline hover:text-ink" onClick={() => setHeaders([...headers, { name: '', value: '' }])}>{tr.addHeader}</button>
        </>
      )}
      <p className="text-xs text-soft">{tr.keyNote}</p>
      {error && <p role="alert" className="text-danger">{error}</p>}
      <button className="btn-main" disabled={busy}>{busy ? tr.connecting : tr.connect}</button>
    </form>
  );
}

export function Connections({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { data = [] } = useConnections();
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} onClose={onClose} aria-label={tr.connections} className="m-auto max-h-[90vh] w-[520px] overflow-y-auto rounded-lg border border-line bg-surface p-5 text-ink backdrop:bg-black/50">
      <div className="flex items-start justify-between">
        <div><h2 className="text-base font-semibold">{tr.connections}</h2><p className="text-soft">{tr.connectionsHint}</p></div>
        <button type="button" aria-label={tr.close} onClick={() => dialog.current?.close()} className="p-1 text-soft hover:text-ink"><Icon name="close" /></button>
      </div>
      <ul className="my-3 divide-y divide-line">{data.map((c) => <Row key={c.id} connection={c} />)}</ul>
      <AddForm />
    </dialog>
  );
}

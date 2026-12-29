import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Lang, type Settings } from '@orca/shared';
import { api } from '../api.ts';
import { changeLanguage } from '../lang.ts';
import { tr } from '../tr.ts';
import { Dialog } from './Dialog.tsx';

function Form({ data, onClose }: { data: Settings; onClose: () => void }) {
  const client = useQueryClient();
  const [value, setValue] = useState(data);
  const [failure, setFailure] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.saveSettings(value);
      await client.invalidateQueries({ queryKey: ['settings'] });
      onClose();
      changeLanguage(value.language);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      {/* Dili anlamayan da bulabilsin diye iki dilde yazılır. */}
      <label className="flex items-center justify-between gap-4">
        <span>Dil / Language</span>
        <select className="field" value={value.language} onChange={(e) => setValue({ ...value, language: Lang.parse(e.target.value) })}>
          <option value="tr">Türkçe</option><option value="en">English</option>
        </select>
      </label>
      <p className="text-soft">{tr.limitsHint}</p>
      {(['maxSessions', 'maxPerProvider'] as const).map((key) => (
        <label key={key} className="flex items-center justify-between gap-4">
          <span>{tr.limits[key]}</span>
          <input type="number" required min={1} max={20} className="field w-20 text-right" value={value[key] || ''} onChange={(e) => setValue({ ...value, [key]: Number(e.target.value) })} />
        </label>
      ))}
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={value.autoSwitch} onChange={(e) => setValue({ ...value, autoSwitch: e.target.checked })} />
        <span>{tr.autoSwitch}<span className="mt-0.5 block text-xs text-soft">{tr.autoSwitchHint}</span></span>
      </label>
      {failure && <p role="alert" className="text-danger">{failure}</p>}
      <div className="flex justify-end"><button className="btn-main">{tr.saveSettings}</button></div>
    </form>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { data, error } = useQuery({ queryKey: ['settings'], queryFn: api.settings, gcTime: 0 });
  return <Dialog title={tr.settings} onClose={onClose}>{data ? <Form data={data} onClose={onClose} /> : <p className="text-soft">{error?.message ?? tr.settingsLoading}</p>}</Dialog>;
}

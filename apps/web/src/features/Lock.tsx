import type { Agent, LockedField } from '@orca/shared';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { act } from '../store/workspace.ts';
import { tr } from '../tr.ts';

/** Kullanıcının belirlediği alan kilitlidir. Kilit açılınca karar yeniden orkestratöre geçer. */
export function Lock({ agent, field, label }: { agent: Agent; field: LockedField; label: string }) {
  if (!agent.locked.includes(field)) return null;
  return (
    <button type="button" className="shrink-0 whitespace-nowrap flex items-center gap-1 text-xs font-normal text-soft hover:text-ink" title={tr.lockedByYou} aria-label={tr.unlockField(label)}
      onClick={() => void act(() => api.updateAgent(agent.id, { unlock: [field] }))}><Icon name="lock" size={12} />{tr.unlock}</button>
  );
}

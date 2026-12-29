import type { Agent } from '@orca/shared';
import { Icon } from '../icons.tsx';
import { useStore } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import { kindColor } from './BeamEdge.tsx';

const WIDTH = 288;

export function HandoffCard({ agents }: { agents: Agent[] }) {
  const card = useStore((s) => s.card);
  const hideCard = useStore((s) => s.hideCard);
  if (!card) return null;
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const shown = card.handoffs.slice(0, 3);

  return (
    <div
      role={card.pinned ? 'dialog' : 'tooltip'}
      aria-label={shown[0]!.title}
      data-testid="handoff-card"
      className={`fixed z-50 space-y-3 rounded-lg border border-line bg-raised p-3 shadow-lg ${card.pinned ? '' : 'pointer-events-none'}`}
      style={{ width: WIDTH, left: Math.min(card.x, innerWidth - WIDTH - 12), top: Math.max(12, Math.min(card.y, innerHeight - 220)) }}
      onKeyDown={(e) => { if (e.key === 'Escape') hideCard(true); }}
    >
      {card.pinned && (
        <button type="button" autoFocus aria-label={tr.close} onClick={() => hideCard(true)} className="absolute top-2 right-2 p-1 text-soft hover:text-ink">
          <Icon name="close" size={14} />
        </button>
      )}
      {shown.map((h) => (
        <div key={h.eventId}>
          <p className="pr-6 text-xs text-soft">
            <span style={{ color: kindColor[h.kind] }} className="font-semibold">{tr.handoff[h.kind]}</span>{' '}
            {name(h.fromAgentId)} → {name(h.toAgentId)}
          </p>
          <p className="mt-1 font-semibold">{h.title}</p>
          <p className="mt-0.5 text-soft">{h.summary}</p>
          {h.artifacts.length > 0 && <p className="mt-1.5 text-xs">{tr.artifacts}: {h.artifacts.map((a) => a.title).join(', ')}</p>}
        </div>
      ))}
      {card.handoffs.length > shown.length && <p className="text-xs text-soft">{tr.more(card.handoffs.length - shown.length)}</p>}
    </div>
  );
}

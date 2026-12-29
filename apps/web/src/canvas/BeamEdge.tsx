import { EdgeLabelRenderer, getSmoothStepPath, type Edge, type EdgeProps } from '@xyflow/react';
import { memo, useSyncExternalStore, type CSSProperties, type MouseEvent } from 'react';
import { agentState, type HandoffKind, type HandoffView } from '@orca/shared';
import { Icon } from '../icons.tsx';
import { lastBetween } from '../store/beams.ts';
import { useStore, useStoreApi } from '../store/workspace.ts';
import { tr } from '../tr.ts';
import { CARD, NODE } from './layout.ts';

const TAIL = [0, 1, 2, 3, 4, 5, 6];
export const kindColor: Record<HandoffKind, string> = {
  assign: 'var(--assign)', deliver: 'var(--deliver)', revise: 'var(--revise)',
  question: 'var(--ask)', answer: 'var(--ask)', escalate: 'var(--ask)',
};

const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const useReducedMotion = () => useSyncExternalStore((cb) => {
  motion.addEventListener('change', cb);
  return () => motion.removeEventListener('change', cb);
}, () => motion.matches);

export const BeamEdge = memo(function BeamEdge(props: EdgeProps<Edge<{ name: string | null; insert: boolean; hang: boolean }>>) {
  const { id, source, target, targetX, targetY } = props;
  // Önerilen ajanın adı yoktur, çizgisi kesiklidir ve araya yönetici eklenmez.
  const name = props.data?.name;
  const hang = props.data?.hang;
  // Dikey sıradaki kartın çizgisi yöneticinin sol kenarından iner ve karta soldan girer.
  const [left, middle] = [targetX - NODE.width / 2, targetY + CARD / 2];
  const start = props.sourceX - NODE.width / 2 + 12;
  const path = hang ? `M ${start} ${props.sourceY} ${left - 16 > start + 1 ? `v 5 H ${left - 16} ` : ''}V ${middle - 8} Q ${left - 16} ${middle} ${left - 8} ${middle} H ${left}` : getSmoothStepPath({ ...props, borderRadius: 14 })[0];
  const mark = hang ? { x: left - 6, y: middle } : { x: targetX, y: targetY - 12 };
  const plus = hang ? { x: left - 6, y: middle + 20 } : { x: targetX + 18, y: targetY - 12 };
  const beam = useStore((s) => s.beams[id]?.[0]);
  const last = useStore((s) => lastBetween(s.view.handoffs, source, target));
  // Çizginin düğmelerine sekmeyle yalnızca alttaki ajan seçiliyken uğranır.
  const tabIndex = useStore((s) => (s.cursor === target ? 0 : -1));
  const working = useStore((s) => agentState(s.view, target).status === 'working');
  const { endBeam, showCard, hideCard, setDialog } = useStoreApi().getState();
  const reduced = useReducedMotion();

  const open = (handoffs: HandoffView[], pinned: boolean) => (e: MouseEvent | React.FocusEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    showCard({ handoffs, x: box.right + 6, y: box.top, pinned });
  };
  const hover = (handoffs: HandoffView[]) => ({
    onMouseEnter: open(handoffs, false), onMouseLeave: () => hideCard(), onClick: open(handoffs, true),
  });
  const kind = beam?.handoffs[0]!.kind ?? last?.kind;
  const style = { '--kind': kind && kindColor[kind] } as CSSProperties;

  return (
    <>
      <path d={path} className="edge-path" data-active={working || !!beam} style={{ ...style, ...(!name && { strokeDasharray: '5 5' }) }} />
      {beam && reduced && (
        <path key={beam.id} d={path} className="beam-flash" style={style} onAnimationEnd={() => endBeam(id, beam.id)} />
      )}
      <EdgeLabelRenderer>
        {name && props.data?.insert && (
          <button
            type="button" tabIndex={tabIndex} aria-label={tr.addManagerAbove(name)} title={tr.addManagerAbove(name)}
            className="nodrag nopan pointer-events-auto absolute flex size-4 items-center justify-center rounded-full border border-line bg-surface text-soft opacity-60 transition-opacity hover:border-petrol hover:text-petrol hover:opacity-100 focus-visible:opacity-100"
            style={{ transform: `translate(-50%, -50%) translate(${plus.x}px, ${plus.y}px)` }}
            onClick={() => setDialog({ kind: 'agent', managerId: source, above: id })}
          ><Icon name="plus" size={10} /></button>
        )}
        {last && (
          <button
            type="button" tabIndex={tabIndex}
            aria-label={`${tr.lastHandoff}: ${last.title}`}
            className="nodrag nopan pointer-events-auto absolute flex size-6 items-center justify-center"
            style={{ ...style, transform: `translate(-50%, -50%) translate(${mark.x}px, ${mark.y}px)` }}
            {...hover([last])}
            onFocus={open([last], false)}
            onBlur={() => hideCard()}
          >
            <i className="size-2 rounded-full border-2 bg-ground" style={{ borderColor: kindColor[last.kind] }} />
          </button>
        )}
        {beam && !reduced && (
          <div
            key={beam.id}
            className="beam"
            data-testid="beam"
            data-events={beam.handoffs.map((h) => h.eventId).join(' ')}
            style={{
              ...style,
              '--path': `path("${path}")`,
              '--direction': beam.route[0]!.up ? 'reverse' : 'normal',
            } as CSSProperties}
          >
            {TAIL.toReversed().map((i) => (
              <div
                key={i}
                className={`beam-dot ${i === 0 ? 'beam-head nodrag nopan' : ''}`}
                style={{ '--i': i } as CSSProperties}
                {...(i === 0 && hover(beam.handoffs))}
                {...(i === TAIL.length - 1 && { onAnimationEnd: () => { hideCard(); endBeam(id, beam.id); } })}
              >
                <i />
                {i === 0 && beam.handoffs.length > 1 && (
                  <b className="absolute top-0 left-7 text-xs">{beam.handoffs.length}</b>
                )}
              </div>
            ))}
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  );
});

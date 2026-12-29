import { useEffect, useState } from 'react';
import type { OrcaEvent } from '@orca/shared';
import type { Store } from './workspace.ts';

/** Olaylar arasındaki uzun beklemeler tekrar oynatmada bu kadar sürer. */
const GAP = 1500;

/** Her olayın oynatma anı, milisaniye. */
export function timeline(events: OrcaEvent[]): number[] {
  let at = 0;
  return events.map((e, i) => (at += i ? Math.min(GAP, Math.max(0, Date.parse(e.ts) - Date.parse(events[i - 1]!.ts))) : 0));
}

export interface Player {
  time: number; length: number; playing: boolean; speed: number;
  toggle: () => void; seek: (time: number) => void; setSpeed: (speed: number) => void;
}

/** Kayıtlı olayları kendi mağazasına zamanı geldikçe verir. */
export function usePlayer(store: Store, events: OrcaEvent[]): Player {
  const [at] = useState(() => timeline(events));
  const length = at.at(-1) ?? 0;
  const applied = () => events.filter((e) => e.seq <= store.getState().view.lastSeq).length;
  const [time, setTime] = useState(() => at[applied() - 1] ?? 0);
  const [playing, setPlaying] = useState(() => applied() === 0);
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    if (!playing) return;
    let index = applied();
    let now = time;
    let shown = time;
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(ts) {
      // Arka planda bekleyen sekme geri gelince ileri sıçramaz.
      now += Math.min(100, Math.max(0, ts - last)) * speed;
      last = ts;
      const from = index;
      while (index < events.length && at[index]! <= now) index++;
      if (index > from) store.getState().feed(events.slice(from, index));
      if (index === events.length) {
        setTime(length);
        setPlaying(false);
        return;
      }
      if (now - shown > 100) setTime(shown = now);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
    // Süre döngünün içinde ilerler, sarınca `seek` oynatmayı yeniden başlatır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed, store]);

  const seek = (to: number) => {
    setPlaying(false);
    setTime(to);
    store.getState().rebuild(events.slice(0, at.filter((t) => t <= to).length));
  };
  const toggle = () => {
    if (!playing && time >= length) {
      setTime(0);
      store.getState().rebuild([]);
    }
    setPlaying(!playing);
  };
  return { time, length, playing, speed, toggle, seek, setSpeed };
}

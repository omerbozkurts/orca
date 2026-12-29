import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from '../icons.tsx';
import { tr } from '../tr.ts';

/** Ortak pencere. `onClose` pencereyi ağaçtan kaldırır, odak açan düğmeye döner. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    dialog.current?.showModal();
    return () => { if (before instanceof HTMLElement) before.focus(); };
  }, []);
  return (
    <dialog ref={dialog} onClose={onClose} aria-label={title} className="m-auto max-h-[85vh] w-[600px] max-w-[92vw] overflow-y-auto rounded-xl border border-line bg-surface p-5 text-ink backdrop:bg-black/50">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">{title}</h2>
        <button type="button" aria-label={tr.close} onClick={onClose}><Icon name="close" /></button>
      </div>
      {children}
    </dialog>
  );
}

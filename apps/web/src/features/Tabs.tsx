import type { KeyboardEvent } from 'react';

interface TabsProps<T extends string> {
  /** Sekmelerle panelini eşleyen kimlik. */
  id: string;
  label: string;
  items: readonly { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className: string;
  item: (active: boolean) => string;
}

/** Sekme satırı. Sekme tuşu satıra bir kez uğrar, sekmeler arasında ok tuşlarıyla gezilir. */
export function Tabs<T extends string>({ id, label, items, value, onChange, className, item }: TabsProps<T>) {
  const move = (e: KeyboardEvent<HTMLElement>) => {
    const at = items.findIndex((t) => t.id === value);
    const to = ({ ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 } as Record<string, number>)[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const index = (to + items.length) % items.length;
    onChange(items[index]!.id);
    e.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')[index]!.focus();
  };
  return (
    <div role="tablist" aria-label={label} className={className} onKeyDown={move}>
      {items.map((t) => (
        <button key={t.id} id={`${id}-${t.id}`} type="button" role="tab" aria-selected={t.id === value} aria-controls={`${id}-panel`} tabIndex={t.id === value ? 0 : -1}
          className={item(t.id === value)} onClick={() => onChange(t.id)}>{t.label}</button>
      ))}
    </div>
  );
}

export const tabPanel = (id: string, value: string) => ({ role: 'tabpanel', id: `${id}-panel`, 'aria-labelledby': `${id}-${value}` }) as const;

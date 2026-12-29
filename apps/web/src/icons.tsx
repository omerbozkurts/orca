import type { AgentStatus } from '@orca/shared';

const paths: Record<string, string> = {
  compass: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm3.5 5.5-2 5-5 2 2-5 5-2Z',
  layers: 'm12 4 8 4-8 4-8-4 8-4Zm-8 8 8 4 8-4M4 16l8 4 8-4',
  pen: 'm4 20 1-4L16 5l3 3L8 19l-4 1Zm10-13 3 3',
  server: 'M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01',
  window: 'M4 5h16v14H4zM4 9h16M7 7h.01',
  flask: 'M9 4h6M10 4v6l-5 9h14l-5-9V4M8 15h8',
  search: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12Zm4.5 10.5L20 20',
  board: 'M4 5h16v14H4zM9.3 5v14M14.7 5v14',
  cycle: 'M5 10a7.5 7.5 0 0 1 13.5-2M19 4v4.5h-4.5M19 14a7.5 7.5 0 0 1-13.5 2M5 20v-4.5h4.5',
  target: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z',
  chart: 'M4 4v16h16M8 16v-4M12.5 16V7M17 16v-6',
  chip: 'M7 7h10v10H7zM10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5',
  cloud: 'M7 18a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.6-1A4.5 4.5 0 0 1 17 18H7Z',
  shield: 'M12 3.5 5 6v5.5c0 4.2 2.8 7.2 7 9 4.2-1.8 7-4.8 7-9V6l-7-2.5Z',
  text: 'M5 6h14M5 10.5h14M5 15h9M5 19.5h6',
  pause: 'M9 6v12M15 6v12', play: 'm8 5 11 7-11 7V5Z', stop: 'M7 7h10v10H7z',
  plus: 'M12 5v14M5 12h14', folder: 'M3 6h6l2 2h10v11H3z', file: 'M6 3h8l4 4v14H6zM14 3v4h4', chevron: 'm9 6 6 6-6 6',
  up: 'm6 15 6-6 6 6', plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8ZM12 17v4', refresh: 'M19 8a8 8 0 1 0 1 6M20 4v5h-5',
  sliders: 'M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  close: 'm6 6 12 12M18 6 6 18', theme: 'M12 4a8 8 0 1 0 0 16V4Z',
  // Durum simgeleri
  idle: 'M8 12h8', working: 'M12 4a8 8 0 1 1-8 8', waiting: 'M12 7v5l3 2M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z',
  approval: 'M12 7v6M12 16.5h.01M12 3 2.5 20h19L12 3Z', done: 'm5 12.5 4.5 4.5L19 7.5', failed: 'm7 7 10 10M17 7 7 17',
};

export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      <path d={paths[name]} />
    </svg>
  );
}

export const statusColor: Record<AgentStatus, string> = {
  idle: 'text-soft', working: 'text-assign', waiting: 'text-soft',
  approval: 'text-revise', done: 'text-deliver', failed: 'text-danger',
};

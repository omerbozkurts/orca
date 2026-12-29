import { expect, it, vi } from 'vitest';
import type { OrcaEvent } from '@orca/shared';
import { timeline } from './player.ts';

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
const { live, makeStore } = await import('./workspace.ts');

const event = (seq: number, second: number, type: string, payload: object, agentId: string | null = null) => ({
  seq, id: String(seq), ts: new Date(second * 1000).toISOString(), projectId: 'p', runId: 'r', taskId: null, agentId, type, payload,
}) as unknown as OrcaEvent;
const events = [
  event(4, 0, 'run.created', { request: 'iş', simulated: false }),
  event(5, 1, 'handoff.sent', { kind: 'assign', fromAgentId: 'o', toAgentId: 'y', title: 'a', summary: '', artifacts: [] }),
  event(9, 600, 'run.status_changed', { from: 'draft', to: 'completed' }),
];

it('uzun beklemeler kısalır, sıra korunur', () => {
  expect(timeline(events)).toEqual([0, 1000, 2500]);
  expect(timeline([])).toEqual([]);
});

it('oynatırken hüzme çıkar, sarınca çıkmaz, süren iş etkilenmez', () => {
  const store = makeStore(true);
  store.setState({ managerOf: new Map([['o', null], ['y', 'o']]) });
  store.getState().feed(events.slice(0, 2));
  expect(store.getState().beams.y).toHaveLength(1);
  store.getState().rebuild(events);
  expect([store.getState().beams, store.getState().view.run?.status, store.getState().view.handoffs.length]).toEqual([{}, 'completed', 1]);
  store.getState().rebuild(events.slice(0, 1));
  expect(store.getState().view.run?.status).toBe('draft');
  expect(live.getState().view.run).toBeNull();
});

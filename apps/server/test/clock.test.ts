import { applyEvent, emptyRunView, workedMs, type OrcaEvent } from '@orca/shared';
import { expect, it } from 'vitest';
import { DEMO_PROJECT } from '../src/org/demo.ts';
import { start, tempDir, until, viewOf, gate } from './helpers.ts';

const at = (minute: number) => new Date(minute * 60_000).toISOString();
/** Olayları [dakika, tür, içerik] olarak alır, görevin `now` dakikasındaki süresini dakika olarak verir. */
function minutes(now: number, ...steps: [number, OrcaEvent['type'], object][]) {
  const packet = { title: 't', goal: 'g', parentId: null, dependsOn: [], acceptanceCriteria: [], complexity: 1 };
  const all: typeof steps = [[0, 'run.created', { request: 'x', simulated: false }], [0, 'run.status_changed', { to: 'running' }], [0, 'task.created', packet], [0, 'task.status_changed', { to: 'running' }], ...steps];
  const view = all.map(([m, type, payload], i) => ({ id: String(i), seq: i + 1, ts: at(m), type, payload, projectId: 'p', runId: 'r', taskId: 't', agentId: 'a' }) as unknown as OrcaEvent)
    .reduce(applyEvent, emptyRunView());
  return workedMs(view.tasks.t!, now * 60_000) / 60_000;
}
const run = (m: number, to: string, extra = {}): [number, 'run.status_changed', object] => [m, 'run.status_changed', { to, ...extra }];
const task = (m: number, to: string): [number, 'task.status_changed', object] => [m, 'task.status_changed', { to }];

it('çalışırken sayar, iş duraklatılınca durur, sürdürülünce kaldığı yerden sayar', () => {
  expect(minutes(5)).toBe(5);
  expect(minutes(120, run(4, 'paused'))).toBe(4);
  expect(minutes(121, run(4, 'paused'), run(120, 'running'))).toBe(5);
});

it('alt görev, inceleme ve onay beklerken durur, ajan inceleme yaparken sayar', () => {
  expect(minutes(116, task(2, 'waiting_children'))).toBe(2);
  expect(minutes(116, task(2, 'waiting_children'), [50, 'agent.busy', { busy: true, text: 'i' }], [53, 'agent.busy', { busy: false, text: '' }])).toBe(5);
  expect(minutes(116, task(3, 'reviewing'), task(60, 'done'))).toBe(3);
  expect(minutes(32, [2, 'approval.requested', { approvalId: 'o' }], [30, 'approval.resolved', { approvalId: 'o' }])).toBe(4);
});

it('Orca kapalıyken geçen süreyi saymaz', async () => {
  expect(minutes(600, run(500, 'paused', { until: at(7) }))).toBe(7);

  const dir = tempDir();
  let app = await start(dir.path, 20);
  try {
    const id = app.orca.runs.create(DEMO_PROJECT, 'Sayfa');
    await gate(app, 'clarification');
    app.orca.runs.message(id, 'Olsun');
    await app.close();
    app = await start(dir.path);
    const events = app.orca.repo.events(DEMO_PROJECT, 0);
    const paused = events.findLast((e) => e.type === 'run.status_changed')!;
    expect(paused.payload).toMatchObject({ to: 'paused', until: events.at(events.indexOf(paused) - 1)!.ts });
    app.orca.runs.resume(id);
    await until(() => viewOf(app).run?.status !== 'paused');
  } finally {
    await app.close();
    dir.remove();
  }
});

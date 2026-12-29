import { expect, it } from 'vitest';
import { emptyRunView, type RunView } from '@orca/shared';
import { fileStatuses } from './file-status.ts';

it('çalışılan, yapay zekâ ve oturum değişikliği sırasıyla öncelik alır', () => {
  const task = { id: 't', agentId: 'a', status: 'running' };
  const view = { ...emptyRunView(), tasks: { t: task }, work: { a: 'src/x.ts' }, aiFiles: { 'src/y.ts': 'b', 'lib/z.ts': 'b' } } as unknown as RunView;
  const marks = fileStatuses(view, [{ path: 'src/y.ts', kind: 'modified' }, { path: 'lib/q.ts', kind: 'added' }, { path: 'doc/w.md', kind: 'added' }]);
  expect(Object.fromEntries([...marks].map(([p, s]) => [p, s.mark]))).toEqual({
    'src/x.ts': 'active', src: 'active', 'src/y.ts': 'ai', 'lib/z.ts': 'ai', lib: 'ai', 'lib/q.ts': 'added', 'doc/w.md': 'added', doc: 'modified',
  });
  const done = { ...view, tasks: { t: { ...task, status: 'done' } } } as unknown as RunView;
  expect(fileStatuses(done, []).get('src/x.ts')).toBeUndefined();
});

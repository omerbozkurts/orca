import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyEvent, emptyRunView, isRunOver, type RunView } from '@orca/shared';
import { buildApp } from '../src/api/app.ts';
import { memorySecrets } from '../src/connections/secrets.ts';
import type { AgentRunOptions } from '../src/engine/agent-run-service.ts';
import type { AgentAdapter } from '../src/providers/types.ts';
import { DEMO_PROJECT } from '../src/org/demo.ts';

export type App = Awaited<ReturnType<typeof buildApp>>;
export const PORT = 4999;

/** Boşluklu ve Türkçe karakterli yol zorunlu senaryodur (mimari bölüm 15). */
export function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'orca Ömer Çığ '));
  return { path: join(dir, 'orca.db'), remove: () => rmSync(dir, { recursive: true, force: true }) };
}

export const start = (dbPath: string, fakeSpeed = 10_000, claude?: AgentAdapter, others?: AgentRunOptions['adapters'], silenceMs?: number, modelsOf?: AgentRunOptions['modelsOf']) => buildApp({
  worktrees: join(dirname(dbPath), 'worktrees'), retryDelays: [5, 5], ...(claude && { adapters: { 'claude-code': claude, anthropic: claude, ...others } }),
  dbPath, samplePath: join(dirname(dbPath), 'ornek-proje'), secrets: memorySecrets(), ports: [PORT], fakeSpeed, ...(silenceMs && { silenceMs }), ...(modelsOf && { modelsOf }),
});

export const viewOf = (app: App, projectId = DEMO_PROJECT): RunView =>
  app.orca.repo.events(projectId, 0).reduce(applyEvent, emptyRunView());

export async function until<T>(read: () => T | undefined | null | false, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > end) throw new Error('Beklenen duruma ulaşılamadı');
    await new Promise((r) => setTimeout(r, 5));
  }
}

export const gate = (app: App, kind: string) => until(() => viewOf(app).approvals.find((a) => a.kind === kind));

/** Bütün onayları vererek işi sonuna kadar yürütür. */
export async function finish(app: App, runId: string, decide: (kind: string) => 'approved' | 'rejected' = () => 'approved') {
  for (;;) {
    const view = await until(() => {
      const v = viewOf(app);
      return (v.approvals.length > 0 || isRunOver(v.run!.status)) && v;
    });
    const approval = view.approvals[0];
    if (!approval) return view;
    if (approval.kind === 'clarification') app.orca.runs.message(runId, 'Evet, iletişim formu olsun');
    else app.orca.runs.resolveApproval(approval.approvalId, decide(approval.kind));
  }
}

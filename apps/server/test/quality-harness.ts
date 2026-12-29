import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach } from 'vitest';
import type { Checks, Finding } from '@orca/shared';
import { app, at, git, nameOf, ok, on, P, plan, requests, root, task, view, write } from './team-harness.ts';

/** Bütün `.txt` dosyalarında "HATA" arayan gerçek bir kontrol komutu. */
const CHECK = "const fs=require('fs');const p=require('path');const bad=fs.readdirSync('.',{recursive:true}).filter(f=>f.endsWith('.txt')&&fs.readFileSync(f,'utf8').includes('HATA'));if(bad.length){console.error('Hatalı dosya: '+bad.join());process.exit(1)}";
export const checks = (setup = ''): Checks => ({ setup, commands: [{ name: 'Testler', command: 'node kontrol.cjs' }] });
export const save = (c: Checks = checks()) => app.orca.agentRuns.saveChecks(P, c);
export const commit = (path: string, content: string) => {
  writeFileSync(join(root, path), content);
  git('add', '-A');
  git('-c', 'user.name=a', '-c', 'user.email=a@b', 'commit', '-m', path);
};
export const finding = (taskId: string, extra: Partial<Finding> = {}) => ({ severity: 'high', file: 'server/api.txt', line: 1, description: 'Yanıt yanlış', taskId, ...extra });
export const taskOf = (agent: string) => app.orca.repo.tasks(view().run!.id).find((t) => t.agentId === at(agent))!.id.split(':').at(-1)!;
export const works = (agent: string) => requests.filter((r) => r.purpose === 'work' && nameOf(r.agentId) === agent);
export const single = (agent = 'backend') => app.orca.agentRuns.create(P, 'API ekle', at(agent), false);

export const setupQuality = () => beforeEach(() => {
  commit('kontrol.cjs', CHECK);
  // Kısa ekip: yalnızca yazılım departmanı.
  on['plan:orkestrator'] = () => plan([task('b', 'yazilim-y')]);
  on['work:frontend'] = (r) => { write(r, 'web/sayfa.txt', 'sayfa\n'); return ok('Sayfa hazır'); };
});

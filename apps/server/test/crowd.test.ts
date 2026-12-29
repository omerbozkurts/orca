import { expect, it } from 'vitest';
import type { Agent } from '@orca/shared';
import { planProblem } from '../src/engine/decisions.ts';
import { judge } from '../src/security/policy.ts';

const head = { id: 'o', name: 'Orkestratör', kind: 'orchestrator', managerId: null, roleId: 'orkestrator', level: null } as Agent;
const hire = (id: string, roleId: string, managerId = 'o') => ({ id, roleId, managerId, reason: '' });
const task = (agentId: string) => ({ id: 'a', agentId, dependsOn: [], title: 'İş', goal: 'İş', context: '', acceptanceCriteria: [], fileScope: [], complexity: 2 });

it('aynı alandan iki uzmanı orkestratöre bağlatmaz, yönetici ister', () => {
  expect(planProblem({ tasks: [task('b')], newAgents: [hire('b', 'backend'), hire('f', 'frontend')] }, [], [head], 50)).toContain('yazilim-y');
  expect(planProblem({ tasks: [task('y')], newAgents: [hire('y', 'yazilim-y'), hire('b', 'backend', 'y'), hire('f', 'frontend', 'y')] }, [], [head], 50)).toBeNull();
  expect(planProblem({ tasks: [task('b')], newAgents: [hire('b', 'backend'), hire('m', 'mimar'), hire('i', 'inceleyici')] }, [], [head], 50)).toBeNull();
});

it('ekranda pencere açan komutu reddeder', () => {
  const action = (command: string) => judge(process.cwd(), 'Bash', { command }).action;
  for (const c of ['start http://localhost:3000', 'cmd /c start "" http://localhost', 'npm test && explorer .', 'Start-Process index.html', '"C:/Program Files/Google/Chrome/chrome.exe" http://localhost']) expect(action(c), c).toBe('deny');
  for (const c of ['npm start', 'node sunucu.js', 'msedge --headless=new --screenshot index.html']) expect(action(c), c).toBe('ask');
});

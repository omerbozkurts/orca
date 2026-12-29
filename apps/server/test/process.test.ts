import { once } from 'node:events';
import { expect, it } from 'vitest';
import { killTree, spawnTree } from '../src/providers/process.ts';
import { until } from './helpers.ts';

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

it('süreç alt süreçleriyle birlikte kapanır', async () => {
  const code = "const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)']);console.log(c.pid);setInterval(()=>{},1000)";
  const parent = spawnTree(process.execPath, ['-e', code], undefined, process.env);
  const [data] = await once(parent.stdout, 'data') as [Buffer];
  const pid = Number(String(data));
  expect(alive(pid)).toBe(true);
  await killTree(parent);
  await until(() => !alive(pid));
  expect(alive(parent.pid!)).toBe(false);
  await killTree(parent);
});

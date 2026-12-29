import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';

const over = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

/** Süreci başlattığı bütün alt süreçlerle kapatır. Yalnızca üstü kapatmak, çalışan komutu sahipsiz bırakır. */
export async function killTree(child: ChildProcess) {
  if (over(child) || !child.pid) return;
  const exited = once(child, 'exit');
  if (process.platform === 'win32') {
    await new Promise<void>((done) => {
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => done());
    });
  } else {
    // Ayrı süreç grubu olarak başlatıldığı için grubun tamamı kapanır.
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
  await Promise.race([exited, new Promise((r) => setTimeout(r, 3000).unref())]);
}

export const spawnTree = (command: string, args: string[], cwd: string | undefined, env: NodeJS.ProcessEnv) =>
  spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, detached: process.platform !== 'win32' });

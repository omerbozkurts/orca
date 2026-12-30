import { spawn } from 'node:child_process';
import { killTree } from '../providers/process.ts';

/**
 * Projenin komutunu Orca adına çalıştıran bekçi süreç. Orca zorla kapanırsa veya çökerse durdurma kodu çalışmaz,
 * ama aradaki girdi hattı kapanır. Bekçi bunu görünce projeyi alt süreçleriyle bitirir.
 */
const child = spawn(process.argv[2]!, { shell: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
child.once('error', (error) => { console.error(error.message); process.exit(1); });
child.once('exit', (code) => process.exit(code ?? 1));

const orphaned = async () => {
  // Windows dışında komut bekçiyle aynı süreç grubundadır.
  if (process.platform !== 'win32') process.kill(-process.pid, 'SIGKILL');
  await killTree(child);
  process.exit(1);
};
process.stdin.once('close', () => void orphaned()).once('error', () => {}).resume();

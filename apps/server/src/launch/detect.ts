import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { nodeProject } from '../quality/checks.ts';

const windows = process.platform === 'win32';
const SCRIPTS = ['dev', 'start', 'baslat', 'başlat', 'serve', 'preview'];

export interface Launch { command: string; setup: string; page: string | null }

/** Projenin nasıl başlatılacağını bulur. Komuta yalnızca bilinen adlar girer, dosyalardaki metin girmez. */
export async function detectLaunch(root: string): Promise<Launch> {
  const files: string[] = await readdir(root).catch(() => []);
  const node = await nodeProject(root, files);
  const setup = node?.install && !files.includes('node_modules') ? node.install : '';
  const page = files.includes('index.html') ? root : existsSync(join(root, 'public', 'index.html')) ? join(root, 'public') : null;
  const first = (...names: string[]) => names.find((n) => files.includes(n));
  const python = (file: string) => {
    const own = windows ? ['.venv', 'Scripts', 'python.exe'] : ['.venv', 'bin', 'python'];
    return `${existsSync(join(root, ...own)) ? own.join(windows ? '\\' : '/') : windows ? 'python' : 'python3'} ${file}`;
  };
  const find = () => {
    const script = SCRIPTS.find((s) => node?.scripts[s]);
    if (script) return `${node!.tool} run ${script}`;
    // Kökte index.html varsa app.js büyük olasılıkla tarayıcıda çalışan dosyadır.
    const js = first('server.js', 'server.mjs') ?? (files.includes('index.html') ? undefined : first('index.js', 'app.js', 'main.js'));
    if (js) return `node ${js}`;
    if (files.includes('Cargo.toml')) return 'cargo run';
    if (files.includes('go.mod')) return 'go run .';
    if (files.some((f) => f.endsWith('.csproj'))) return 'dotnet run';
    if (files.includes('manage.py')) return python('manage.py runserver');
    const py = first('app.py', 'main.py', 'giris.py');
    if (py) return python(py);
    if (page) return '';
    const scripts = files.filter((f) => f.endsWith('.py'));
    if (scripts.length === 1 && /^[\w-]+\.py$/.test(scripts[0]!)) return python(scripts[0]!);
    const batch = windows && files.find((f) => /^(baslat|başlat|start|run)\.(bat|cmd)$/i.test(f));
    return batch ? `.\\${batch}` : '';
  };
  return { command: find(), setup, page };
}

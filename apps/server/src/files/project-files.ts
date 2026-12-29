import { open, readdir, realpath, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { type DirectoryListing, type FileContent, type FileEntry, tx } from '@orca/shared';
import { AppError, notFound } from '../errors.ts';

const IGNORED = new Set(['.git', 'node_modules', 'dist', 'build', 'out', 'target', '.next', '.venv', 'venv', '__pycache__', '.gradle', '.idea', '.vs', 'bin', 'obj', 'coverage', '.cache']);
const MAX_FILE = 1024 * 1024;

export const isIgnored = (path: string) => path.split('/').some((part) => IGNORED.has(part));
export const toPosix = (path: string) => path.split(sep).join('/');

function readable(error: unknown): never {
  if (error instanceof AppError) throw error;
  const { code } = error as NodeJS.ErrnoException;
  if (code === 'ENOENT' || code === 'ENOTDIR') throw notFound('Dosya veya klasör');
  if (code === 'EPERM' || code === 'EACCES') throw new AppError(403, tx('Bu klasöre erişim izni yok', 'No permission to access this folder'));
  throw error;
}

const inside = (root: string, target: string) => {
  const rel = relative(root, target);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
};

/** Bağlantılar çözüldükten sonra da proje dışına çıkılmasını engeller. */
async function locate(root: string, path: string) {
  const base = await realpath(root);
  const target = resolve(base, path);
  if (!inside(base, target)) throw new AppError(400, tx('Yol proje klasörünün dışında', 'The path is outside the project folder'));
  const real = await realpath(target);
  if (!inside(base, real)) throw new AppError(400, tx('Yol proje klasörünün dışında', 'The path is outside the project folder'));
  return real;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'tr', { numeric: true });

export async function listFiles(root: string, path: string): Promise<FileEntry[]> {
  try {
    const entries = await readdir(await locate(root, path), { withFileTypes: true });
    return entries.filter((e) => e.name !== '.git' && (e.isDirectory() || e.isFile())).map((e): FileEntry => {
      const child = path ? `${path}/${e.name}` : e.name;
      return { name: e.name, path: child, dir: e.isDirectory(), ignored: isIgnored(child) };
    }).sort((a, b) => Number(b.dir) - Number(a.dir) || byName(a, b));
  } catch (error) {
    return readable(error);
  }
}

export async function readFile(root: string, path: string): Promise<FileContent> {
  try {
    const file = await open(await locate(root, path), 'r');
    try {
      const info = await file.stat();
      if (!info.isFile()) throw notFound('Dosya');
      if (info.size > MAX_FILE) return { path, size: info.size, content: null, reason: 'large' };
      const data = await file.readFile();
      if (data.subarray(0, 8192).includes(0)) return { path, size: info.size, content: null, reason: 'binary' };
      return { path, size: info.size, content: data.toString('utf8'), reason: null };
    } finally {
      await file.close();
    }
  } catch (error) {
    return readable(error);
  }
}

/** Klasör seçici: yalnızca klasör adlarını verir. Yol yoksa sık kullanılan yerleri ve sürücüleri listeler. */
export async function listDirectories(path: string | undefined): Promise<DirectoryListing> {
  if (!path) {
    const home = homedir();
    const places = [
      { name: tx('Masaüstü', 'Desktop'), path: join(home, 'Desktop') }, { name: tx('Belgeler', 'Documents'), path: join(home, 'Documents') },
      { name: basename(home), path: home },
      ...(process.platform === 'win32'
        ? Array.from({ length: 24 }, (_, i) => `${String.fromCharCode(67 + i)}:\\`).map((p) => ({ name: p, path: p }))
        : [{ name: '/', path: '/' }]),
    ];
    return { path: null, parent: null, dirs: places.filter((p) => existsSync(p.path)) };
  }
  if (!isAbsolute(path)) throw new AppError(400, tx('Tam klasör yolu gerekli', 'A full folder path is required'));
  try {
    const here = resolve(path);
    const entries = await readdir(here, { withFileTypes: true });
    const up = dirname(here);
    return {
      path: here,
      parent: up === here ? null : up,
      dirs: entries.filter((e) => e.isDirectory() && !/^[.$]/.test(e.name) && e.name !== 'System Volume Information')
        .map((e) => ({ name: e.name, path: join(here, e.name) })).sort(byName),
    };
  } catch (error) {
    return readable(error);
  }
}

/** Proje olarak açılabilecek klasörü doğrular ve gerçek yolunu döndürür. */
export async function projectRoot(path: string): Promise<string> {
  const clean = path.replace(/^"(.*)"$/, '$1');
  if (!isAbsolute(clean)) throw new AppError(400, tx('Tam klasör yolu gerekli', 'A full folder path is required'));
  try {
    const root = await realpath(clean);
    if (!(await stat(root)).isDirectory()) throw new AppError(400, tx('Bu bir klasör değil', 'This is not a folder'));
    // Sürücünün veya kullanıcı klasörünün tamamı izlenmez.
    if (inside(root, await realpath(homedir())) || dirname(root) === root) {
      throw new AppError(400, tx('Bu klasör çok geniş. Projenin kendi klasörünü seç.', 'This folder is too broad. Choose the project folder itself.'));
    }
    return root;
  } catch (error) {
    return readable(error);
  }
}

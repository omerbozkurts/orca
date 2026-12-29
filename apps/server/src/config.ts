import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const number = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return value !== undefined && Number.isFinite(n) && n >= 0 ? n : fallback;
};

const hasFiles = (path: string) => existsSync(path) && readdirSync(path).length > 0;
const rename = (from: string, to: string) => {
  try {
    renameSync(from, to);
    return true;
  } catch {
    return false; // Başka bir program klasörü açık tutuyor olabilir, sonraki açılışta yeniden denenir.
  }
};

/** Proje eskiden Orke adındaydı. Taşınamayan veri eski yerinde kullanılmaya devam eder. */
function dataHome(base: string) {
  const [now, old] = [join(base, 'Orca'), join(base, 'Orke')];
  if (existsSync(now) || !existsSync(old)) return now;
  // Git, çalışma kopyalarını tam yollarıyla kaydeder. Kopya varken klasör taşınmaz.
  return !hasFiles(join(old, 'worktrees')) && rename(old, now) ? now : old;
}
function databaseIn(dir: string) {
  const [now, old] = [join(dir, 'orca.db'), join(dir, 'orke.db')];
  if (existsSync(now) || !existsSync(old)) return now;
  // Günlük dosyası doluysa veritabanından ayrılamaz: önce o taşınır, olmazsa hiçbiri taşınmaz.
  const moved: string[] = [];
  for (const end of ['-wal', '-shm', '']) {
    if (!existsSync(old + end)) continue;
    if (!rename(old + end, now + end)) {
      for (const m of moved) rename(now + m, old + m);
      return old;
    }
    moved.push(end);
  }
  return now;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const base = env.LOCALAPPDATA ?? join(homedir(), '.local', 'share');
  const dataDir = env.ORCA_DATA_DIR ?? dataHome(base);
  mkdirSync(dataDir, { recursive: true });
  return {
    port: number(env.ORCA_PORT, 4317),
    webPort: number(env.ORCA_WEB_PORT, 5173),
    dbPath: databaseIn(dataDir),
    worktrees: join(dataDir, 'worktrees'),
    samplePath: join(dataDir, 'ornek-proje'),
    /** Simülasyon hızı: 1 normal, 5 beş kat hızlı. */
    fakeSpeed: number(env.ORCA_FAKE_SPEED, 1) || 1,
  };
}
export type Config = ReturnType<typeof loadConfig>;

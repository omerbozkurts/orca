import { watch, type FSWatcher } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileChange } from '@orca/shared';
import { isIgnored, toPosix } from './project-files.ts';

const DELAY = 150;
const MAX_CHANGES = 2000;

/** Proje açıldığından beri diskte değişen dosyaları tutar. Kimin değiştirdiğine bakmaz. */
class ProjectWatcher {
  readonly changes = new Map<string, FileChange>();
  readonly listeners = new Set<(changes: FileChange[]) => void>();
  readonly #root: string;
  readonly #since = Date.now();
  readonly #pending = new Set<string>();
  #watcher: FSWatcher | null = null;
  #timer: NodeJS.Timeout | undefined;

  constructor(root: string) {
    this.#root = root;
    try {
      this.#watcher = watch(root, { recursive: true }, (_event, name) => {
        const path = name === null ? '' : toPosix(name);
        if (!path || isIgnored(path)) return;
        this.#pending.add(path);
        this.#timer ??= setTimeout(() => void this.#flush(), DELAY);
      });
      this.#watcher.on('error', () => this.close());
    } catch {
      // Klasör taşınmış veya silinmiş olabilir: proje yine açılır, canlı değişiklik gösterilmez.
    }
  }

  async #flush() {
    this.#timer = undefined;
    const paths = [...this.#pending];
    this.#pending.clear();
    let touched = false;
    for (const path of paths) {
      const info = await stat(join(this.#root, path)).catch(() => null);
      const old = this.changes.get(path);
      if (!info) {
        // Bu oturumda oluşup silinen geçici dosya iz bırakmaz.
        if (old?.kind === 'added') this.changes.delete(path);
        else this.changes.set(path, { path, kind: 'deleted' });
        touched = true;
      } else if (info.isFile() && info.mtimeMs >= this.#since - 1000 && this.changes.size < MAX_CHANGES) {
        const added = old?.kind === 'added' || (!old && info.birthtimeMs >= this.#since);
        this.changes.set(path, { path, kind: added ? 'added' : 'modified' });
        touched = true;
      } else if (info.isDirectory()) {
        touched = true;
      }
    }
    if (touched) for (const listener of this.listeners) listener([...this.changes.values()]);
  }

  close() {
    clearTimeout(this.#timer);
    this.#watcher?.close();
    this.#watcher = null;
  }
}

export class WatcherPool {
  readonly #watchers = new Map<string, ProjectWatcher>();

  open(projectId: string, root: string) {
    let watcher = this.#watchers.get(projectId);
    if (!watcher) this.#watchers.set(projectId, watcher = new ProjectWatcher(root));
    return watcher;
  }
  close(projectId: string) {
    this.#watchers.get(projectId)?.close();
    this.#watchers.delete(projectId);
  }
  closeAll() {
    for (const id of [...this.#watchers.keys()]) this.close(id);
  }
}

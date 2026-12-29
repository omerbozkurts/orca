import { activePaths, type FileChange, type RunView } from '@orca/shared';

export type Mark = 'active' | 'ai' | 'added' | 'modified';
export interface FileStatus { mark: Mark; agentId: string | null }

const rank: Record<Mark, number> = { active: 3, ai: 2, added: 1, modified: 1 };

/** Dosyanın durumu üst klasörlerine de yansır. Öncelik: çalışılan, yapay zekâ, oturum değişikliği. */
export function fileStatuses(view: RunView, files: FileChange[]): Map<string, FileStatus> {
  const out = new Map<string, FileStatus>();
  const mark = (path: string, status: FileStatus) => {
    const parts = path.split('/');
    for (let i = parts.length; i > 0; i--) {
      const at = parts.slice(0, i).join('/');
      const old = out.get(at);
      // Klasör "yeni" sayılmaz, içindeki değişikliği gösterir.
      const next = i < parts.length && status.mark === 'added' ? { ...status, mark: 'modified' as const } : status;
      if (!old || rank[next.mark] > rank[old.mark]) out.set(at, next);
    }
  };
  for (const [path, agentId] of activePaths(view)) mark(path, { mark: 'active', agentId });
  for (const [path, agentId] of Object.entries(view.aiFiles)) mark(path, { mark: 'ai', agentId });
  for (const f of files) if (f.kind !== 'deleted') mark(f.path, { mark: f.kind, agentId: null });
  return out;
}

export const markColor: Record<Mark, string> = {
  active: 'text-accent', ai: 'text-revise', added: 'text-deliver', modified: 'text-deliver',
};

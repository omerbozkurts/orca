export interface FileEntry {
  name: string;
  /** Proje köküne göre, `/` ile ayrılmış yol. */
  path: string;
  dir: boolean;
  /** Bağımlılık ve derleme klasörleri: gösterilir ama izlenmez. */
  ignored: boolean;
}
export interface FileContent { path: string; size: number; content: string | null; reason: 'binary' | 'large' | null }
export interface FileChange { path: string; kind: 'added' | 'modified' | 'deleted' }
export interface DirectoryListing {
  path: string | null;
  parent: string | null;
  dirs: { name: string; path: string }[];
}

export interface GitState {
  repo: boolean;
  /** Takip deposu projede değil, Orca'nın veri klasöründedir. */
  hidden: boolean;
  /** Commit yoksa veya HEAD bir dalda değilse null. */
  branch: string | null;
  /** Commit edilmemiş dosya sayısı. */
  dirty: number;
}
export interface RunDiff {
  files: { path: string; added: number; removed: number }[];
  patch: string;
  truncated: boolean;
}

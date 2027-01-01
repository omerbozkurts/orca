import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { type GitState, type RunDiff, tx } from '@orca/shared';
import { AppError, conflict } from '../errors.ts';

const MAX_PATCH = 1024 * 1024;
const IDENTITY = ['-c', 'user.name=Orca', '-c', 'user.email=orca@localhost'];

/** Git istenmeyen projelerin takip deposu: proje klasörü -> Orca'nın veri klasöründeki git klasörü. */
const hidden = new Map<string, string>();

interface Result { code: number; out: string; err: string }

function exec(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<Result> {
  const store = hidden.get(cwd);
  return new Promise((resolve, reject) => {
    execFile('git', ['-c', 'core.longpaths=true', '-c', 'core.quotepath=off', ...(store ? [`--git-dir=${store}`, `--work-tree=${cwd}`] : []), ...args], {
      cwd, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...env },
    }, (error, out, err) => {
      if (error && typeof error.code !== 'number') reject(new AppError(500, tx('git çalıştırılamadı. Git kurulu mu?', 'Could not run git. Is Git installed?')));
      else resolve({ code: error ? Number(error.code) : 0, out, err });
    });
  });
}

/** Git'in program olarak çalıştırdığı ayarlar ve yerlerine geçen zararsız değerler. Adın ortasındaki bölüm serbesttir. */
const PROGRAMS: [RegExp, string][] = [
  [/^filter\..*\.(clean|smudge|process)$/s, ''], [/^filter\..*\.required$/s, 'false'],
  [/^diff\.(external|.*\.command)$/s, 'false'], [/^diff\..*\.textconv$/s, 'cat'],
  [/^merge\..*\.driver$/s, 'git merge-file --marker-size=%L %A %O %B'],
  [/^gpg\.(openpgp\.)?program$/, 'gpg'], [/^gpg\.x509\.program$/, 'gpgsm'], [/^gpg\.ssh\.program$/, 'ssh-keygen'], [/^gpg\.ssh\.defaultkeycommand$/, 'false'],
  [/^core\.sshcommand$/, 'ssh'], [/^core\.(askpass|alternaterefscommand)$|^gc\.recentobjectshook$/, 'true'], [/^core\.gitproxy$/, 'none'],
  [/^credential\.(.*\.)?helper$/s, ''], [/^remote\..*\.uploadpack$/s, 'git-upload-pack'], [/^submodule\.recurse$/, 'false'],
];
/** `git lfs install --local` ile yazılan ayar bilinen bir programdır, kapatılırsa büyük dosyalar bozulur. */
const LFS = /^git-lfs (clean -- %f|smudge( --skip)? -- %f|filter-process( --skip)?)$/;

/**
 * Hazır gelen bir klasörün `.git/config` dosyası ve kancaları program başlatabilir. Bu ortamda çalışan git, projenin
 * kendi ayarındaki programları çalıştırmaz. Kullanıcının genel ayarları geçerli kalır.
 */
export async function safeGitEnv(root: string, inherited = process.env.GIT_CONFIG_PARAMETERS): Promise<{ GIT_CONFIG_PARAMETERS: string }> {
  const { out } = await exec(root, ['config', '--show-scope', '-z', '--get-regexp', '^(filter|diff|merge|gpg|core|gc|credential|remote|submodule|protocol)\\.']);
  const parts = out.split('\0');
  const trusted = new Map<string, string>();
  const own = new Map<string, string>();
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [key = '', ...value] = parts[i + 1]!.split('\n');
    (parts[i] === 'local' || parts[i] === 'worktree' ? own : trusted).set(key, value.join('\n'));
  }
  const safe: [string, string][] = [['core.hooksPath', devNull], ['core.fsmonitor', 'false']];
  for (const [key, value] of own) {
    const known = PROGRAMS.find(([pattern]) => pattern.test(key));
    // Yardımcılar liste olarak birikir, boş değer listeyi sıfırlar.
    if (key.startsWith('credential.') && known) safe.push([key, '']);
    if (known && !LFS.test(value)) safe.push([key, trusted.get(key) ?? known[1]]);
    if (key.startsWith('protocol.')) safe.push(['protocol.ext.allow', 'never']);
  }
  const quote = (text: string) => `'${text.replace(/'/g, "'\\''")}'`;
  return { GIT_CONFIG_PARAMETERS: [...(inherited ? [inherited] : []), ...safe.map(([k, v]) => `${quote(k)}=${quote(v)}`)].join(' ') };
}

/** Yalnızca kayıtları okuyan komutlar projenin programlarını çalıştırmaz, ayarı ayrıca okumaya gerek kalmaz. */
const PLAIN = new Set(['rev-parse', 'symbolic-ref', 'config', 'ls-tree', 'for-each-ref', 'rev-list', 'merge-base', 'init', '--exec-path']);

/** Komutlar kabuksuz çalışır. Projenin kancaları ve git ayarındaki programlar tetiklenmez. */
export const run = async (cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<Result> => exec(cwd, args, env ?? (PLAIN.has(args[0]!) ? {} : await safeGitEnv(cwd)));

const git = (cwd: string, ...args: string[]) => gitWith(undefined, cwd, ...args);
async function gitWith(env: NodeJS.ProcessEnv | undefined, cwd: string, ...args: string[]) {
  const r = await run(cwd, args, env);
  if (r.code !== 0) throw new AppError(500, tx(`git ${args.find((a) => !a.startsWith('-') && !a.includes('='))} başarısız: ${r.err.trim().slice(0, 400)}`, `git ${args.find((a) => !a.startsWith('-') && !a.includes('='))} failed: ${r.err.trim().slice(0, 400)}`));
  return r.out.trim();
}

const isRepo = async (root: string) => (await run(root, ['rev-parse', '--is-inside-work-tree'])).out.trim() === 'true';

export async function gitState(root: string): Promise<GitState> {
  if (!(await isRepo(root))) return { repo: false, hidden: false, branch: null, dirty: 0 };
  // Değişiklikler iş başlarken kendiliğinden kaydedilir, kullanıcının yapacağı bir şey yoktur.
  if (hidden.has(root)) return { repo: true, hidden: true, branch: HIDDEN_BRANCH, dirty: 0 };
  // Aktarma sürerken Windows'ta HEAD bir an okunamayabilir, "commit yok" demeden önce yeniden bakılır.
  const readHead = async () => {
    for (let i = 0; ; i++) {
      const head = await run(root, ['rev-parse', '--verify', 'HEAD']);
      if (head.code === 0 || i === 3) return head;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const [head, branch, status] = await Promise.all([
    readHead(), run(root, ['symbolic-ref', '--short', '-q', 'HEAD']),
    // Alt modüllerin kendi ayar dosyası vardır, içlerine bakılmaz.
    run(root, ['status', '--porcelain', '--ignore-submodules=dirty', '--', '.']),
  ]);
  return {
    repo: true,
    hidden: false,
    branch: head.code === 0 && branch.code === 0 ? branch.out.trim() : null,
    dirty: status.out.split('\n').filter(Boolean).length,
  };
}

const IGNORE = 'node_modules/\ndist/\nbuild/\n.venv/\n__pycache__/\n.env\n.env.*\n!.env.example\n*.pem\n*.key\n';

/** Kullanıcı istediğinde depo kurar ve ilk commit'i atar. */
export async function gitInit(root: string) {
  if (!(await isRepo(root))) await git(root, 'init');
  const ignore = join(root, '.gitignore');
  if (!existsSync(ignore)) {
    await writeFile(ignore, IGNORE);
  }
  const [head, env, who] = await Promise.all([run(root, ['rev-parse', '--verify', 'HEAD']), safeGitEnv(root), identity(root)]);
  if (head.code === 0) return;
  await gitWith(env, root, 'add', '-A', '--', '.');
  await gitWith(env, root, ...who, 'commit', '--allow-empty', '-m', tx('İlk commit', 'Initial commit'));
}

const HIDDEN_BRANCH = 'main';
/** Takip deposunun kullanımda olduğunu gösterir. Silinince depo ve içindeki yarım işler kalır. */
const MARK = 'orca-kullanimda';

/** Sunucu açılırken, takibi Orca'da duran projeyi deposuna bağlar. */
export function linkHidden(root: string, store: string) {
  if (existsSync(join(store, MARK))) hidden.set(root, store);
}

/** Projeye dosya eklemeden takip deposunu kurar. */
export async function useHidden(root: string, store: string) {
  if (!existsSync(join(store, 'HEAD'))) {
    await mkdir(store, { recursive: true });
    await git(store, 'init', '--bare');
    await git(store, 'symbolic-ref', 'HEAD', `refs/heads/${HIDDEN_BRANCH}`);
  }
  // Dosyalar satır sonlarına dokunulmadan saklanır, kullanıcının imza ayarı bu depoda geçmez.
  for (const [key, value] of [['core.bare', 'false'], ['core.autocrlf', 'false'], ['core.safecrlf', 'false'], ['commit.gpgsign', 'false']] as const) {
    await git(store, 'config', '--file', join(store, 'config'), key, value);
  }
  await mkdir(join(store, 'info'), { recursive: true });
  await writeFile(join(store, 'info', 'exclude'), `${IGNORE}.next/\nvenv/\n.gradle/\n.vs/\n.cache/\n`);
  hidden.set(root, store);
  try {
    await saveHidden(root);
    await writeFile(join(store, MARK), '');
  } catch (error) {
    hidden.delete(root);
    throw error;
  }
}

export async function leaveHidden(root: string, store: string) {
  await rm(join(store, MARK), { force: true });
  hidden.delete(root);
}

/** Takip Orca'daysa projenin o anki hali kaydedilir. Projenin kendi deposuna commit atılmaz. */
export async function saveHidden(root: string) {
  if (!hidden.has(root)) return;
  await git(root, 'add', '-A', '--', '.');
  const head = await run(root, ['rev-parse', '--verify', '-q', 'HEAD']);
  if (head.code === 0 && (await run(root, ['diff', '--cached', '--quiet'])).code === 0) return;
  await git(root, ...IDENTITY, 'commit', '--no-verify', '--allow-empty', '-m', tx('Projenin hali', 'Project state'));
}

/** Kullanıcının kendi kimliği varsa o kullanılır. */
const identity = async (root: string) => ((await run(root, ['config', 'user.email'])).code === 0 ? [] : IDENTITY);

export interface Worktree { path: string; cwd: string; branch: string; baseCommit: string; baseBranch: string }
export const branchOf = (runId: string) => `orca/${runId.slice(0, 8)}/run`;

export async function addWorktree(root: string, base: string, runId: string): Promise<Worktree> {
  const baseCommit = await git(root, 'rev-parse', 'HEAD');
  const baseBranch = await git(root, 'symbolic-ref', '--short', 'HEAD');
  // Proje, deponun bir alt klasörü olabilir.
  const prefix = await git(root, 'rev-parse', '--show-prefix');
  const path = join(base, runId.slice(0, 8));
  const branch = branchOf(runId);
  await mkdir(dirname(path), { recursive: true });
  await git(root, 'worktree', 'add', '-b', branch, path, baseCommit);
  return { path, cwd: join(path, prefix), branch, baseCommit, baseBranch };
}

/** Görevin kopyası, üst işin o anki dalından açılır. Yarım kalmış kopya yeniden kullanılır. */
export async function addTaskWorktree(root: string, path: string, branch: string, from: string) {
  if (!existsSync(path)) {
    const known = (await run(root, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`])).code === 0;
    await git(root, 'worktree', 'add', ...(known ? [path, branch] : ['-b', branch, path, from]));
  }
  return { cwd: join(path, await git(root, 'rev-parse', '--show-prefix')), commit: await git(root, 'rev-parse', from) };
}

export const headOf = (cwd: string) => git(cwd, 'rev-parse', 'HEAD');

/** Kontrollerin kopyası. Dalı yoktur ve kurulmuş bağımlılıklar turlar arasında korunur. */
export async function checkoutAt(root: string, path: string, commit: string) {
  if (!existsSync(path)) {
    await git(root, 'worktree', 'prune');
    await git(root, 'worktree', 'add', '--detach', path, commit);
  } else {
    await git(path, 'checkout', '--detach', '--force', commit);
    await run(path, ['clean', '-fd', '-e', 'node_modules', '-e', '.venv']);
  }
  return join(path, await git(root, 'rev-parse', '--show-prefix'));
}

const MANIFEST = /(^|\/)(package(-lock)?\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|requirements[^/]*\.txt|pyproject\.toml|poetry\.lock|uv\.lock|Cargo\.(toml|lock)|go\.(mod|sum)|[^/]+\.csproj)$/;
/** Bağımlılık dosyalarının özeti. Değişmediyse hazırlık yeniden çalışmaz. */
export const manifestKey = async (cwd: string, commit: string) =>
  (await git(cwd, 'ls-tree', '-r', '--full-tree', commit)).split('\n').filter((l) => MANIFEST.test(l.split('\t')[1] ?? '')).map((l) => l.replace(/^\S+ \S+ /, '')).join('\n');

export async function removeWorktree(root: string, path: string) {
  // Windows'ta yeni kapanan süreç klasörü kısa süre kilitli tutabilir.
  for (let i = 0; i < 5 && existsSync(path); i++) {
    const r = await run(root, ['worktree', 'remove', '--force', path]);
    if (r.code !== 0) await new Promise((done) => setTimeout(done, 300));
  }
  if (existsSync(path)) await rm(path, { recursive: true, force: true }).catch(() => undefined);
}

const PREFIX = 'refs/heads/';
const runBranches = async (root: string, runId: string) =>
  (await git(root, 'for-each-ref', '--format=%(refname)', `${PREFIX}orca/${runId.slice(0, 8)}/`)).split('\n').filter(Boolean).map((r) => r.slice(PREFIX.length));

/** İş dalına girmemiş değişiklik taşıyan dallar. */
export async function unmergedBranches(root: string, runId: string, baseCommit: string) {
  const kept: string[] = [];
  for (const branch of await runBranches(root, runId)) {
    if (await git(root, 'rev-list', '--count', `${baseCommit}..${branch}`) === '0') continue;
    const merged = branch !== branchOf(runId) && (await run(root, ['merge-base', '--is-ancestor', branch, branchOf(runId)])).code === 0;
    if (!merged) kept.push(branch);
  }
  return kept;
}

/** İşin bütün kopyalarını ve `keep` dışındaki dallarını siler. */
export async function cleanRun(root: string, base: string, runId: string, keep: string[]) {
  const short = runId.slice(0, 8);
  const names = (await readdir(base).catch(() => [])).filter((n) => n === short || n.startsWith(`${short}-`));
  // Kontrol kopyasındaki paketler bağlantı içerebilir. `rm` bağlantıyı izlemez, yalnızca kendisini siler.
  await rm(join(base, `${short}-kalite`), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  for (const name of names) await removeWorktree(root, join(base, name));
  await run(root, ['worktree', 'prune']);
  for (const branch of await runBranches(root, runId)) if (!keep.includes(branch)) await run(root, ['branch', '-D', branch]);
}

const unmerged = async (cwd: string) =>
  (await run(cwd, ['diff', '--name-only', '--diff-filter=U', '-z'])).out.split('\0').filter(Boolean);
const merging = async (cwd: string) => (await run(cwd, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).code === 0;

/** Çakışan dosyaları döndürür, boşsa birleşme bitmiştir. Yarım kalmış birleşme sürdürülür. */
export async function mergeInto(cwd: string, branch: string, message: string): Promise<string[]> {
  if (await merging(cwd)) return unmerged(cwd);
  const r = await run(cwd, [...IDENTITY, 'merge', '--no-ff', '--no-verify', '-m', message, branch]);
  if (r.code === 0) return [];
  const files = await unmerged(cwd);
  if (!files.length) throw new AppError(500, tx(`Dal birleştirilemedi: ${(r.err || r.out).trim().slice(0, 300)}`, `Could not merge the branch: ${(r.err || r.out).trim().slice(0, 300)}`));
  return files;
}

/** Çakışma işareti kalan dosyalar. */
export async function conflictMarkers(cwd: string, files: string[]) {
  const top = await git(cwd, 'rev-parse', '--show-toplevel');
  const left: string[] = [];
  for (const f of files) if (/^(<{7} |>{7} )/m.test(await readFile(join(top, f), 'utf8').catch(() => ''))) left.push(f);
  return left;
}
export async function finishMerge(cwd: string) {
  if (!(await merging(cwd))) return;
  await git(cwd, 'add', '-A');
  await git(cwd, ...IDENTITY, 'commit', '--no-verify', '--no-edit');
}
export const abortMerge = async (cwd: string) => { if (await merging(cwd)) await run(cwd, ['merge', '--abort']); };

/** Ajan commit atmaz, değişiklikleri motor işler. */
export async function commitAll(worktree: string, message: string, exclude: string[] = []): Promise<boolean> {
  await git(worktree, 'add', '-A', ...(exclude.length ? ['--', ':/', ...exclude.map((p) => `:(exclude,literal)${p}`)] : []));
  if ((await run(worktree, ['diff', '--cached', '--quiet'])).code === 0) return false;
  await git(worktree, ...IDENTITY, 'commit', '-m', message);
  return true;
}

/** Git'in yok saymadığı, izlenmeyen dosya ve klasörler. */
export const untracked = async (cwd: string) =>
  (await git(cwd, 'ls-files', '--others', '--exclude-standard', '--directory', '--no-empty-directory', '-z')).split('\0').filter(Boolean).map((p) => p.replace(/\/$/, ''));
export const modified = async (cwd: string) => (await git(cwd, 'diff', '--name-only', '--relative', '-z')).split('\0').filter(Boolean);
export const restore = async (cwd: string, paths: string[]) => { if (paths.length) await git(cwd, 'checkout', '--', ...paths.map((p) => `:(literal)${p}`)); };

export async function diff(root: string, baseCommit: string, ref: string): Promise<RunDiff> {
  const range = `${baseCommit}..${ref}`;
  const [stats, patch] = await Promise.all([
    git(root, 'diff', '--no-ext-diff', '--no-renames', '--numstat', '-z', range),
    git(root, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', range),
  ]);
  return {
    files: stats.split('\0').filter(Boolean).map((line) => {
      const [added, removed, ...path] = line.split('\t');
      return { path: path.join('\t'), added: Number(added) || 0, removed: Number(removed) || 0 };
    }),
    patch: patch.slice(0, MAX_PATCH),
    truncated: patch.length > MAX_PATCH,
  };
}

/** Çakışma, kullanıcının çalışma dizinine dokunmadan önce denenir. */
export async function mergeRun(root: string, baseBranch: string, runId: string, message: string) {
  await saveHidden(root);
  const branch = branchOf(runId);
  const current = (await run(root, ['symbolic-ref', '--short', '-q', 'HEAD'])).out.trim();
  if (current !== baseBranch) throw conflict(tx(`İş "${baseBranch}" dalından başladı, şu an "${current || 'dalsız commit'}" açık. O dala dönüp yeniden dene.`, `The run started from "${baseBranch}", but "${current || 'a detached commit'}" is checked out now. Switch back to that branch and try again.`));
  const trial = await run(root, ['merge-tree', '--write-tree', '--name-only', 'HEAD', branch]);
  if (trial.code !== 0) throw conflict(tx('Bu arada projede yaptığın değişikliklerle çakışma var. Sohbetten ajana düzeltmesini söyleyebilir veya işi iptal edebilirsin.', 'This conflicts with changes you made in the project meanwhile. Ask the agent in chat to fix it, or cancel the run.'));
  const merged = await run(root, [...(await identity(root)), 'merge', '--no-ff', '--no-verify', '-m', message, branch]);
  if (merged.code === 0) return;
  await run(root, ['merge', '--abort']);
  throw conflict(/overwritten by merge/.test(merged.err)
    ? tx('Commit edilmemiş değişikliklerin aynı dosyalarda. Önce onları commit’le, sonra yeniden aktar.', 'You have uncommitted changes in the same files. Commit them first, then apply again.')
    : tx(`Aktarılamadı: ${merged.err.trim().slice(0, 300)}`, `Could not apply: ${merged.err.trim().slice(0, 300)}`));
}

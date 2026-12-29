import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export type Verdict = { action: 'allow' } | { action: 'deny'; reason: string } | { action: 'ask'; command: string; detail: string };

const allow: Verdict = { action: 'allow' };
const deny = (reason: string): Verdict => ({ action: 'deny', reason });

/** Bitişik bayrak (`-g.env`) ve Windows'un yok saydığı sondaki nokta (`.env.`) da gizli dosyayı açar. */
const SECRET = /(^|[\\/\s"'=:,{]|\s-[\w-]*)(\.env(?!\.example)(\.[\w.-]*)?|\.npmrc|\.netrc|\.git-credentials|id_(rsa|ed25519|ecdsa)|credentials(\.json)?|[\w.-]+\.(pem|key|pfx))\.*($|[\s"';|&),}])|[\\/]\.(ssh|aws|azure|gnupg|codex|copilot)([\\/]|$)/i;
export const isSecretPath = (path: string) => SECRET.test(path);
const PATH_KEYS: Record<string, string> = {
  Read: 'file_path', Edit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path', Glob: 'path', Grep: 'path',
};
const HARMLESS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'Skill', 'StructuredOutput']);

const outside = (rel: string) => rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);

/** Gerçek yolun köke göre konumu. Kök dışındaysa null. */
function insideWorktree(root: string, path: string): string | null {
  const target = resolve(root, path);
  // Önce yalnızca metne bakılır: ağ yoluna dokunmak bile o sunucuya bağlanır.
  if (outside(relative(root, target))) return null;
  // Henüz olmayan dosyada en yakın var olan üst klasör çözülür, bağlantıyla dışarı çıkılamaz.
  let existing = target;
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  const rel = relative(realpathSync.native(root), join(realpathSync.native(existing), relative(existing, target)));
  return outside(rel) ? null : rel;
}

const GIT_WRITE = /\bgit\b(?:\s+-\S+(?:\s+[^\s-]\S*)?)*\s+(push|commit|checkout|switch|branch|reset|rebase|merge|stash|clean|worktree|remote|config|tag|gc|restore|update-ref|filter-branch|cherry-pick|revert|am|pull|fetch|clone)\b/i;
const SYSTEM = /\b(shutdown|schtasks|setx|regedit|reg\s+(add|delete|import)|netsh|bcdedit|diskpart|mkfs|sudo|runas|format\s+[a-z]:)\b/i;
const REMOVE = /\b(rm|rmdir|del|erase|rd|unlink|shred|Remove-Item)\b/i;
/** Kullanıcının ekranında pencere açan komutlar. `npm start` gibi komutlar kapsam dışıdır. */
const OPENS = /(^|[;&|(\n]\s*|\bcmd(\.exe)?\s+\/{1,2}c\s+)(start|explorer(\.exe)?|xdg-open|open|Start-Process|saps|Invoke-Item|ii)(\s|$)/i;
const BROWSER = /(^|[;&|(\n]\s*)(google-chrome|chrome|msedge|firefox|brave)(\s|$)|\b(chrome|msedge|firefox|brave)\.exe\b/i;
const OUTSIDE = /(^|[\s"'=,:])(~|\/|[a-z]:|\$|%\w+%|\\\\)|\.\.([\\/\s"']|$)/i;
const SIMPLE = /^[\w\s./:=@,'"+-]+$/;
const SAFE = /^(git\s+(status|diff|log|show|ls-files|blame)|ls|pwd|echo|cat|head|tail|wc|grep)(\s|$)/;
/** Codex'in Windows'ta kullandığı okuma komutları. İki nokta yasaktır: başka sürücüyü veya `env:` gibi sağlayıcıları açar. */
const SAFE_PS = /^(Get-Content|Get-ChildItem|Select-String|Get-Location|Test-Path|Measure-Object|Select-Object|Sort-Object|rg)(\s|$)/i;
const SIMPLE_PS = /^[\w\s./\\=@,'"+*-]+$/;
const ROOTED = /(^|[\s"'=,+])[\\/~]|\\\\/;
const RG_FLAGS = /\s(--(pre|hidden|no-ignore|follow|search-zip|unrestricted|hostname-bin)|-\w*[uLz.])/;
/** Aynı komut PowerShell'de çalışırsa ortam değişkenlerini veya kayıt defterini okur. */
const PS_DRIVE = /\b(env|variable|function|alias|cert|wsman|registry|hk\w+):/i;
/** PowerShell tek başına satır başı karakterini de yeni satır sayar. Boşluk ve sekme dışındaki her ayırıcı ikinci bir komut gizleyebilir. */
const HIDDEN_BREAK = /[^\S \t]/;
const SAFE_FLAGS = /\s--?(output|ext-diff|textconv|exec|open-files-in-pager|O|no-index)\b/i;
/** Klasörün tamamını tarayan `grep`, adı yazılmayan gizli dosyayı da okur. `rg` gizli dosyaları atlar. */
const GREP_ALL = /^grep\s(.*\s)?-(\w*[rRd]|-(r|de|di))/;
const LISTS_FILES = /^(ls|Get-ChildItem)(\s|$)/i;
const READS_PIPED = /^(cat|Get-Content|Select-String)(\s|$)/i;

/** Kabuk tırnakları ve ters bölüyü atar: `.e"n"v` ile `.env` aynı dosyadır. Denetim her okunuşa bakar. */
const readings = (text: string) => {
  const bare = text.replace(/["']/g, '');
  return [text, bare, bare.replace(/\\/g, '')];
};

const inGit = (rel: string) => rel.toLowerCase().split(sep).some((p) => p.replace(/[. ]+$/, '') === '.git');

/** Komutta geçen her yol, bağlantılar çözülünce de çalışma klasöründe kalmalı ve gizli olmamalı. */
const staysInside = (root: string, part: string) => [...readings(part).flatMap((r) => r.split(/[\s,=:"']+/)), ...(part.match(/"[^"]*"|'[^']*'/g) ?? []).map((q) => q.slice(1, -1))]
  .map((word) => word.replace(/^-+\w/, '')).filter(Boolean).every((word) => {
    const rel = insideWorktree(root, word);
    return rel !== null && !SECRET.test(rel) && !inGit(rel);
  });

const PRIVATE_HOST = /^(localhost|.*\.(local|localhost|internal|lan|home|corp)|\d+(\.\d+){3}|\[.*\]|[^.]+)\.?$/i;

/** Arama serbesttir. Sayfa açmak, adresin içinde bilgi taşıyabildiği için her site bir kez sorulur. */
function judgeWeb(tool: string, input: Record<string, unknown>): Verdict {
  if (tool === 'WebSearch') return allow;
  const url = URL.parse(typeof input.url === 'string' ? input.url : '');
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || PRIVATE_HOST.test(url.hostname)) return deny('Bu adres açılamaz, yalnızca herkese açık web sayfaları okunur.');
  return { action: 'ask', command: url.origin, detail: url.href };
}

/** Ajanın araç çağrısını değerlendirir. Bilinmeyen araç reddedilir, tanınmayan komut kullanıcıya sorulur. */
export function judge(root: string, tool: string, input: Record<string, unknown>, access: 'read' | 'write' = 'write', web = false): Verdict {
  if (web && (tool === 'WebSearch' || tool === 'WebFetch')) return judgeWeb(tool, input);
  const verdict = evaluate(root, tool, input);
  if (access === 'write') return verdict;
  if (['Write', 'Edit', 'NotebookEdit'].includes(tool)) return deny('Bu görevde dosya değiştiremezsin.');
  return verdict.action === 'ask' ? deny('Bu görevde yalnızca okuyan komutlar çalışır.') : verdict;
}

function evaluate(root: string, tool: string, input: Record<string, unknown>): Verdict {
  if (HARMLESS.has(tool)) return allow;
  if (tool in PATH_KEYS) {
    const value = input[PATH_KEYS[tool]!];
    const path = typeof value === 'string' ? value : '.';
    const rel = insideWorktree(root, path);
    // İki nokta, Windows'ta dosyanın gizli akışlarını adresler.
    if (rel === null || rel.includes(':')) return deny('Yalnızca çalışma klasöründeki dosyalara erişebilirsin.');
    if (SECRET.test(path) || SECRET.test(rel) || (typeof input.glob === 'string' && SECRET.test(input.glob))) return deny('Kimlik bilgisi dosyalarına erişilemez.');
    const parts = rel.toLowerCase().split(sep).map((p) => p.replace(/[. ]+$/, ''));
    if (inGit(rel)) return deny('.git klasörüne erişilemez.');
    // Buradaki ayarlar kanca olarak kod çalıştırabilir.
    if (parts.includes('.claude') && !['Read', 'Glob', 'Grep'].includes(tool)) return deny('Araç ayarları değiştirilemez.');
    return allow;
  }
  if (tool !== 'Bash' || typeof input.command !== 'string') return deny(`${tool} aracı bu ajana kapalı.`);

  const command = input.command.trim();
  if (input.run_in_background) return deny('Arka planda komut çalıştırılamaz.');
  const forms = readings(command);
  if (forms.some((c) => GIT_WRITE.test(c))) return deny('Git geçmişini ve dalları Orca yönetir. Dosyaları düzenlemen yeterli, commit gerekmez.');
  if (forms.some((c) => SECRET.test(c))) return deny('Kimlik bilgisi dosyalarına erişilemez.');
  if (forms.some((c) => SYSTEM.test(c))) return deny('Sistem ayarlarını değiştiren komutlar kapalı.');
  if (forms.some((c) => OPENS.test(c) || (BROWSER.test(c) && !/--headless\b/.test(c)))) return deny('Kullanıcının ekranında pencere veya tarayıcı açılamaz. Gerekiyorsa görünmez (headless) dene.');
  if (forms.some((c) => REMOVE.test(c)) && forms.some((c) => OUTSIDE.test(c))) return deny('Çalışma klasörü dışında silme yapılamaz.');
  // Zincirin her parçası tek başına güvenliyse bütünü de güvenlidir.
  const readsOnly = (part: string) => SIMPLE.test(part) && SAFE.test(part)
    && !readings(part).some((r) => OUTSIDE.test(r) || SAFE_FLAGS.test(r) || PS_DRIVE.test(r) || GREP_ALL.test(r));
  const readsWithPs = (part: string) => SIMPLE_PS.test(part) && SAFE_PS.test(part)
    // Yıldız, gizli dosyanın adını yazmadan içeriğini okutabilir.
    && (!part.includes('*') || /^(Get-ChildItem|Test-Path)\s/i.test(part))
    && !readings(part).some((r) => OUTSIDE.test(r) || ROOTED.test(r) || (/^rg\s/i.test(r) && RG_FLAGS.test(r)));
  // PowerShell'de listelenen dosyalar boruyla okuma komutuna verilirse gizli olanların da içeriği okunur.
  const pipeReads = (parts: string[]) => parts.some((p, i) => READS_PIPED.test(p) && parts.slice(0, i).some((before) => LISTS_FILES.test(before)));
  const safeChain = (chain: string) => {
    const parts = chain.split('|').map((p) => p.trim());
    return !pipeReads(parts) && parts.every((p, i) => (readsOnly(p) || readsWithPs(p)) && !(i > 0 && /^Get-Content/i.test(p)) && staysInside(root, p));
  };
  if (!HIDDEN_BREAK.test(command) && command.split(/&&|\|\||;/).every(safeChain)) return allow;
  return { action: 'ask', command, detail: typeof input.description === 'string' ? input.description : '' };
}

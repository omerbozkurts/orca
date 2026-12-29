export interface Symbol { line: number; name: string; kind: string; depth: number }

const rules: Record<string, [RegExp, string][]> = {
  js: [
    [/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([\w$]+)/, 'sınıf'],
    [/^\s*(?:export\s+)?(?:declare\s+)?interface\s+([\w$]+)/, 'arayüz'],
    [/^\s*(?:export\s+)?type\s+([\w$]+)\s*(?:<.*>)?\s*=/, 'tip'],
    [/^\s*(?:export\s+)?(?:const\s+)?enum\s+([\w$]+)/, 'enum'],
    [/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/, 'işlev'],
    [/^\s*(?:export\s+)?const\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*(?::[^=]+)?=>/, 'işlev'],
    [/^\s+(?:public\s+|private\s+|protected\s+|static\s+|async\s+|get\s+|set\s+|override\s+)*(?!if\b|for\b|while\b|switch\b|catch\b|return\b|function\b|super\b)(#?[\w$]+)\s*\([^)]*\)\s*(?::[^{]+)?\{\s*$/, 'yöntem'],
    [/^export\s+const\s+([\w$]+)/, 'sabit'],
  ],
  py: [[/^\s*class\s+(\w+)/, 'sınıf'], [/^\s*(?:async\s+)?def\s+(\w+)/, 'işlev']],
  c: [
    [/^\s*(?:[\w@]+\s+)*(?:class|record|struct)\s+(\w+)/, 'sınıf'],
    [/^\s*(?:\w+\s+)*interface\s+(\w+)/, 'arayüz'],
    [/^\s*(?:\w+\s+)*enum\s+(\w+)/, 'enum'],
    [/^\s*(?:(?:public|private|protected|internal|static|final|virtual|override|abstract|async|synchronized)\s+)+[\w<>[\],.?\s]*?(\w+)\s*\([^;]*$/, 'yöntem'],
  ],
  go: [[/^type\s+(\w+)/, 'tip'], [/^func\s+(?:\([^)]*\)\s*)?(\w+)/, 'işlev']],
  rs: [[/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+(\w+)/, 'tip'], [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/, 'işlev'], [/^\s*impl(?:<[^>]*>)?\s+(.+?)\s*\{/, 'impl']],
  php: [[/^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait)\s+(\w+)/, 'sınıf'], [/^\s*(?:(?:public|private|protected|static)\s+)*function\s+(\w+)/, 'işlev']],
  md: [[/^(#{1,4}\s+.+)/, 'başlık']],
};
const families: Record<string, string> = {
  ts: 'js', tsx: 'js', js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', vue: 'js', svelte: 'js', py: 'py',
  java: 'c', cs: 'c', kt: 'c', go: 'go', rs: 'rs', php: 'php', md: 'md',
};

/** Dosyanın ana hatlarını satır kalıplarıyla çıkarır. Tam çözümleyici değildir. */
export function outline(text: string, fileName: string): Symbol[] {
  const family = families[fileName.split('.').pop()?.toLowerCase() ?? ''];
  if (!family) return [];
  const found: Symbol[] = [];
  let fenced = false;
  text.split('\n').forEach((line, i) => {
    if (line.length > 400) return;
    if (family === 'md') {
      if (line.startsWith('```')) fenced = !fenced;
      if (fenced) return;
    }
    for (const [pattern, kind] of rules[family]!) {
      const name = pattern.exec(line)?.[1];
      if (!name) continue;
      const hashes = /^#+/.exec(name)?.[0].length;
      if (family === 'md' && hashes) found.push({ line: i + 1, name: name.slice(hashes).trim(), kind, depth: hashes - 1 });
      else found.push({ line: i + 1, name, kind, depth: /^\s/.test(line) ? 1 : 0 });
      break;
    }
  });
  return found;
}

/** Codex komutu kabuğa sarılı gösterir: `"…\powershell.exe" -Command "git status"`. İzin denetimi içteki komuta bakar. */
export function unwrapCommand(command: string): string {
  const words: string[] = [];
  let rest = command.trim();
  while (rest) {
    let word = '';
    // Tek sözcük, yan yana duran tırnaklı ve tırnaksız parçalardan oluşabilir.
    while (rest && !/^\s/.test(rest)) {
      const m = /^"((?:[^"\\]|\\[\s\S])*)"/.exec(rest) ?? /^'([^']*)'/.exec(rest) ?? /^[^\s"']+/.exec(rest);
      if (!m) return command;
      word += m[0][0] === '"' ? m[1]!.replace(/\\(["\\$`])/g, '$1') : m[1] ?? m[0];
      rest = rest.slice(m[0].length);
    }
    words.push(word);
    rest = rest.trimStart();
  }
  const shell = words[0]?.split(/[\\/]/).at(-1)?.toLowerCase().replace(/\.exe$/, '');
  const last = words.at(-1)!;
  const flags = words.slice(1, -1).map((w) => w.toLowerCase());
  const known = shell === 'powershell' || shell === 'pwsh' ? flags.at(-1) === '-command' && flags.slice(0, -1).every((f) => ['-noprofile', '-nologo', '-noninteractive'].includes(f))
    : (shell === 'bash' || shell === 'sh' || shell === 'zsh') ? flags.length === 1 && ['-lc', '-c'].includes(flags[0]!)
      : shell === 'cmd' && flags.length === 1 && flags[0] === '/c';
  return known ? last : command;
}

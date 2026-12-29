/** Yamayı dosyalara böler ve başlık satırlarını atar. Sıra, dosya listesiyle aynıdır. */
export function splitPatch(patch: string): string[][] {
  if (!patch) return [];
  return patch.split(/^(?=diff --git )/m).map((part) => {
    const lines = part.replace(/\n$/, '').split('\n');
    const start = lines.findIndex((l) => l.startsWith('@@') || l.startsWith('Binary files'));
    return start < 0 ? [] : lines.slice(start);
  });
}

import { expect, it } from 'vitest';
import { splitPatch } from './patch.ts';

it('yamayı dosyalara böler, içerikteki benzer satırı dosya sanmaz', () => {
  const patch = [
    'diff --git a/a.ts b/a.ts', 'index 1..2 100644', '--- a/a.ts', '+++ b/a.ts', '@@ -1 +1 @@', '-eski', '+diff --git a/x b/x',
    'diff --git a/r.png b/r.png', 'index 1..2', 'Binary files a/r.png and b/r.png differ',
    'diff --git a/bos b/bos', 'new file mode 100644',
  ].join('\n');
  expect(splitPatch(patch)).toEqual([
    ['@@ -1 +1 @@', '-eski', '+diff --git a/x b/x'], ['Binary files a/r.png and b/r.png differ'], [],
  ]);
  expect(splitPatch('')).toEqual([]);
});

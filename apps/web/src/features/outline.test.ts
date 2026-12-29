import { describe, expect, it } from 'vitest';
import { outline } from './outline.ts';

const names = (text: string, file: string) => outline(text, file).map((s) => `${s.line}:${s.name}`);

describe('kod yapısı', () => {
  it('TypeScript bildirimlerini bulur, denetim yapılarını saymaz', () => {
    const code = 'export interface A {}\nexport class B {\n  async run(x: number): Promise<void> {\n    if (x) {\n    }\n  }\n}\nconst f = (a) => a;\nexport function* g() {}\n';
    expect(names(code, 'x.ts')).toEqual(['1:A', '2:B', '3:run', '8:f', '9:g']);
  });
  it('Python, Java ve Markdown', () => {
    expect(names('class A:\n    def b(self):\n', 'x.py')).toEqual(['1:A', '2:b']);
    expect(names('public class A {\n  private static int b(int c) {\n    return d(c);\n', 'A.java')).toEqual(['1:A', '2:b']);
    expect(names('# Bir\n```\n# değil\n```\n## İki', 'x.md')).toEqual(['1:Bir', '5:İki']);
  });
});

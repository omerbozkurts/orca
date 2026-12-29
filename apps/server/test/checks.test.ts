import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectChecks, hasTests, runCheck } from '../src/quality/checks.ts';
import { tempDir } from './helpers.ts';

let dir: ReturnType<typeof tempDir>;
let root: string;
beforeEach(() => { dir = tempDir(); root = join(dirname(dir.path), 'Proje ğü'); mkdirSync(root); });
afterEach(() => { dir.remove(); });
const pkg = (value: object) => { writeFileSync(join(root, 'package.json'), JSON.stringify(value)); };
const signal = () => new AbortController().signal;

describe('komut bulma', () => {
  it('betikleri ve paket yöneticisini tanır, hazır npm testini saymaz', async () => {
    pkg({ scripts: { test: 'echo "Error: no test specified" && exit 1', lint: 'eslint .', deploy: 'x' }, devDependencies: { eslint: '1' } });
    writeFileSync(join(root, 'pnpm-lock.yaml'), '');
    const found = await detectChecks(root);
    expect(found).toEqual({ setup: 'pnpm install --frozen-lockfile', commands: [{ name: 'Lint', command: 'pnpm run lint' }] });
    expect(hasTests(found)).toBe(false);
  });
  it('bozuk veya olmayan package.json ile boş döner', async () => {
    expect((await detectChecks(root)).commands).toEqual([]);
    writeFileSync(join(root, 'package.json'), '{');
    expect((await detectChecks(root)).commands).toEqual([]);
  });
});

describe('komut çalıştırma', () => {
  it('çıkış kodunu ve Türkçe çıktıyı alır, anahtarları gizler', async () => {
    writeFileSync(join(root, 'a.cjs'), "console.log('ğüşı sk-abcdefghijklmnopqrstuv');process.exit(3)");
    const r = await runCheck('node a.cjs', root, signal());
    expect(r).toMatchObject({ exitCode: 3, output: 'ğüşı ***' });
  });
  it('olmayan komut başarısızdır', async () => {
    expect((await runCheck('olmayan-komut-xyz', root, signal())).exitCode).not.toBe(0);
  });
  it('sağlayıcı anahtarını komuta vermez', async () => {
    process.env.ANTHROPIC_API_KEY = 'gizli';
    const r = await runCheck('node -p "String(process.env.ANTHROPIC_API_KEY)"', root, signal());
    delete process.env.ANTHROPIC_API_KEY;
    expect(r.output).toBe('undefined');
  });
  it('süresi dolunca alt süreçleriyle durur', async () => {
    writeFileSync(join(root, 'a.cjs'), "require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{stdio:'inherit'});setTimeout(()=>{},60000)");
    const started = Date.now();
    const r = await runCheck('node a.cjs', root, signal(), 1000);
    expect(r.exitCode).toBeNull();
    expect(r.output).toContain('bitmedi');
    expect(Date.now() - started).toBeLessThan(8000);
  });
});

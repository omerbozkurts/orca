import { expect, test, type Page } from '@playwright/test';

/** Verilen süre boyunca kare aralıklarını ve ekrandaki en çok hüzmeyi ölçer. */
const measure = (page: Page, ms: number) => page.evaluate((length) => new Promise<{ fps: number; p95: number; worst: number; beams: number }>((resolve) => {
  const gaps: number[] = [];
  let beams = 0;
  const start = performance.now();
  let last = start;
  requestAnimationFrame(function tick(now) {
    gaps.push(now - last);
    last = now;
    beams = Math.max(beams, document.querySelectorAll('[data-testid=beam]').length);
    if (now - start < length) return void requestAnimationFrame(tick);
    gaps.sort((a, b) => a - b);
    resolve({ fps: Math.round(gaps.length / ((now - start) / 1000)), p95: Math.round(gaps[Math.floor(gaps.length * 0.95)]!), worst: Math.round(gaps.at(-1)!), beams });
  });
}), ms);

test('50 ajan ve 20 hüzmeyle akıcı kalır', async ({ page }, info) => {
  await page.goto('/');
  await expect.poll(() => page.locator('.react-flow__node').count()).toBeGreaterThanOrEqual(49);
  await expect(page.getByTestId('beam').nth(19)).toBeAttached();
  const team = await measure(page, 8000);
  await page.screenshot({ path: info.outputPath('ekip.png') });

  // Yakınlaştırılmış ve kaydırılan şema.
  await page.getByRole('button', { name: /zoom in/i }).click({ clickCount: 3 });
  const box = (await page.locator('.react-flow').boundingBox())!;
  const moving = measure(page, 5000);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 40);
  await page.mouse.down();
  for (let i = 0; i < 40; i++) await page.mouse.move(box.x + box.width / 2 + Math.sin(i / 4) * 200, box.y + box.height - 40, { steps: 3 });
  await page.mouse.up();
  const drag = await moving;

  await page.getByRole('tab', { name: 'Geçmiş' }).click();
  await page.getByRole('button', { name: 'Ölçek denemesi işini oynat' }).click();
  await page.getByLabel('Oynatma hızı').selectOption('2');
  await expect(page.getByTestId('beam').first()).toBeAttached();
  const replay = await measure(page, 5000);
  await page.screenshot({ path: info.outputPath('oynatma.png') });
  console.log(JSON.stringify({ team, drag, replay }));
  expect(team.beams).toBeGreaterThanOrEqual(20);
  for (const m of [team, drag, replay]) {
    expect(m.fps).toBeGreaterThanOrEqual(45);
    expect(m.p95).toBeLessThanOrEqual(34);
  }
});

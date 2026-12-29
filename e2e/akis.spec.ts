import { expect, test } from '@playwright/test';
import type { ServerMessage } from '@orca/shared';

test('yeni sayfa örneği baştan sona izlenir', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  // Yayınlanan canlı aktarımlar ile ekranda görünen hüzmeler karşılaştırılır.
  const sent = new Set<string>();
  page.on('websocket', (ws) => {
    let history = Infinity;
    ws.on('framereceived', ({ payload }) => {
      const m = JSON.parse(String(payload)) as ServerMessage;
      if (m.type === 'hello') history = m.lastSeq;
      else if (m.type === 'event' && m.event.type === 'handoff.sent' && m.event.seq > history) sent.add(m.event.id);
    });
  });
  const seen = new Set<string>();
  await page.exposeFunction('beamSeen', (ids: string) => ids.split(' ').forEach((id) => seen.add(id)));
  await page.addInitScript(() => {
    const report = (window as unknown as { beamSeen: (ids: string) => void }).beamSeen;
    new MutationObserver(() => {
      for (const b of document.querySelectorAll<HTMLElement>('[data-events]')) report(b.dataset.events!);
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-events'] });
  });

  await page.goto('/');
  const card = (name: string) => page.locator('.react-flow__node', { hasText: name });
  await expect(card('Orkestratör')).toBeVisible();
  await page.screenshot({ path: info.outputPath('1-bos.png') });

  await page.getByPlaceholder('Web siteme yeni bir sayfa ekle').fill('Web siteme yeni bir sayfa ekle');
  await page.getByRole('button', { name: 'Gönder' }).click();
  await page.getByPlaceholder('Yanıtını yaz').fill('Evet, iletişim formu olsun');
  await page.getByRole('button', { name: 'Gönder' }).click();
  await page.getByRole('button', { name: 'Planı onayla' }).click();

  // Hüzmenin üzerine gelince durur ve açıklar.
  const head = page.locator('.beam-head').first();
  await expect(head).toBeVisible();
  await head.hover({ force: true });
  await expect(page.getByTestId('handoff-card')).toContainText('Sayfa tasarımı');
  await expect(head).toHaveCSS('animation-play-state', 'paused');
  await page.screenshot({ path: info.outputPath('2-huzme.png') });
  await page.mouse.move(700, 800);
  await expect(page.getByTestId('handoff-card')).toBeHidden();

  // İzin beklerken yenileme durumu korur.
  await expect(page.getByTestId('approval')).toContainText('npm install zod', { timeout: 30_000 });
  await expect(card('Backend Geliştirici')).toContainText('Onay istiyor');
  await expect(page.getByTestId('beam')).toHaveCount(0, { timeout: 15_000 });
  await page.waitForTimeout(1500);
  const texts = () => page.locator('.react-flow__node').allTextContents().then((t) => t.map((x) => x.replace(/\d+:\d\d/, '')));
  const before = await texts();
  await page.reload();
  await expect(page.getByTestId('approval')).toContainText('npm install zod');
  await expect.poll(texts).toEqual(before);
  await expect(page.getByTestId('beam')).toHaveCount(0);

  // Dosya ağacı: çalışılan dosya petrol mavisi, yapay zekânın değiştirdiği turuncu.
  const file = (path: string) => page.locator(`[data-path="${path}"]`);
  await expect(file('src/IletisimSayfasi.tsx')).toHaveAttribute('data-mark', 'active');
  await expect(file('src/IletisimSayfasi.tsx')).toHaveCSS('color', 'rgb(69, 179, 196)');
  await expect(file('server/IletisimServisi.ts')).toHaveAttribute('data-mark', 'ai');
  await expect(file('server/IletisimServisi.ts')).toHaveCSS('color', 'rgb(243, 163, 92)');

  // Son aktarım işareti aynı bilgiyi klavyeyle de açar.
  await page.getByRole('button', { name: /Son aktarım: Form servisi/ }).focus();
  await expect(page.getByTestId('handoff-card')).toContainText('Yazılım Yöneticisi → Backend Geliştirici');
  await page.screenshot({ path: info.outputPath('3-izin.png') });

  await page.getByRole('button', { name: 'Bu kez izin ver' }).click();
  await expect(page.getByTestId('approval')).toContainText('projeye aktarılsın mı', { timeout: 45_000 });
  await page.getByRole('button', { name: 'Aktar', exact: true }).click();
  await expect(page.getByTestId('run-status')).toHaveText('Tamamlandı');
  await expect(page.getByText('12/12 görev')).toBeVisible();
  await expect(page.getByTestId('beam')).toHaveCount(0, { timeout: 15_000 });
  expect(sent.size).toBeGreaterThan(15);
  expect(seen).toEqual(sent);

  expect(errors).toEqual([]);
});

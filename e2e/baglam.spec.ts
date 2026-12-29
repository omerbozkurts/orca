import { expect, test } from '@playwright/test';

test('bağlam ögeleri kapatılır, konuşma temizlenir ve ayarlar kalıcıdır', async ({ page }, info) => {
  await page.goto('/');
  const card = (name: string) => page.locator('.react-flow__node', { hasText: name });
  await page.getByPlaceholder('Web siteme yeni bir sayfa ekle').fill('Sayfa');
  await page.getByRole('button', { name: 'Gönder' }).click();
  for (const name of ['Varsayımla devam et', 'Planı onayla', 'Bu kez izin ver', 'Aktar']) {
    await page.getByRole('button', { name, exact: true }).click();
  }
  await expect(page.getByTestId('run-status')).toHaveText('Tamamlandı');

  await card('Backend Geliştirici').getByRole('button').click();
  await page.getByRole('tab', { name: 'Bağlam' }).click();
  const total = page.getByTestId('context-total');
  const first = await total.textContent();
  await expect(page.getByRole('switch', { name: 'api-tasarimi, kullanılıyor' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('baglam.png') });
  await page.getByRole('switch', { name: 'github, kullanılmıyor' }).click();
  await expect(page.getByRole('switch', { name: 'github, kapalı' })).toHaveAttribute('aria-checked', 'false');
  await expect(total).not.toHaveText(first!);
  await page.getByRole('button', { name: 'Kullanılmayanları kapat' }).click();
  await expect(page.getByRole('switch', { name: /kullanılmıyor/ })).toHaveCount(0);
  await page.getByRole('switch', { name: 'Otomatik sıkıştırma' }).click();
  await expect(page.getByRole('slider')).toHaveCount(0);
  await page.getByRole('button', { name: 'Bağlamı temizle' }).click();
  await expect(page.getByTestId('clear-suggestion')).toHaveCount(0);

  // Ayarlar yenilemeden sonra da geçerlidir.
  await page.reload();
  await card('Backend Geliştirici').getByRole('button').click();
  await page.getByRole('tab', { name: 'Bağlam' }).click();
  await expect(page.getByRole('switch', { name: 'github, kapalı' })).toBeVisible();
  await page.getByRole('button', { name: 'Kapat', exact: true }).click();
  await page.getByRole('button', { name: 'Temayı değiştir' }).click();
  await page.getByRole('tab', { name: 'Token' }).click();
  await page.screenshot({ path: info.outputPath('acik.png') });
  await page.getByRole('button', { name: 'Hepsini temizle' }).click();
  await expect(page.getByRole('button', { name: 'Hepsini temizle' })).toHaveCount(0);
});

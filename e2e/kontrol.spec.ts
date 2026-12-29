import { expect, test } from '@playwright/test';

test('iş duraklatılır, sürdürülür ve iptal edilir; hareket azaltma tercihine uyulur', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByPlaceholder('Web siteme yeni bir sayfa ekle').fill('Sayfa');
  await page.getByRole('button', { name: 'Gönder' }).click();
  await page.getByRole('button', { name: 'Varsayımla devam et' }).click();
  await page.getByRole('button', { name: 'Planı onayla' }).click();

  await expect(page.locator('.beam-flash').first()).toBeAttached();
  await expect(page.getByTestId('beam')).toHaveCount(0);

  await page.getByRole('button', { name: 'Duraklat' }).click();
  await expect(page.getByTestId('run-status')).toHaveText('Duraklatıldı');
  const log = page.getByText(/^Son olay/);
  const text = await log.textContent();
  await page.waitForTimeout(1200);
  await expect(log).toHaveText(text!);

  // Açık görevi olan ajanda temizleme önerilmez.
  await page.locator('.react-flow__node', { hasText: 'Orkestratör' }).getByRole('button').click();
  await page.getByRole('tab', { name: 'Bağlam' }).click();
  await expect(page.getByText('Açık görevi varken temizlenemez.')).toBeVisible();
  await expect(page.getByTestId('clear-suggestion')).toHaveCount(0);

  await page.getByRole('button', { name: 'Sürdür' }).click();
  await expect(log).not.toHaveText(text!);
  await page.getByRole('button', { name: 'İptal et' }).click();
  await expect(page.getByTestId('run-status')).toHaveText('İptal edildi');
  await expect(page.getByPlaceholder('Web siteme yeni bir sayfa ekle')).toBeEnabled();
});

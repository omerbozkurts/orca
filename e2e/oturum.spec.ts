import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('ChatGPT hesabıyla Orca içinden oturum açılır', async ({ page, context }, info) => {
  await context.route('https://giris.invalid/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Giriş</title>' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Bağlantılar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Bağlantılar' });
  const button = dialog.getByRole('button', { name: /^Codex.*: Oturum aç$/ });
  await expect(button).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: info.outputPath('kapali.png') });

  const opened = context.waitForEvent('page');
  await button.click();
  expect((await opened).url()).toBe('https://giris.invalid/oturum');
  await expect(dialog.getByText('Girişi açılan sayfada tamamla')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Sayfa açılmadıysa buradan aç' })).toHaveAttribute('href', 'https://giris.invalid/oturum');
  await page.bringToFront();
  await page.screenshot({ path: info.outputPath('bekliyor.png') });
  const { violations } = await new AxeBuilder({ page }).include('dialog').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);

  await expect(dialog.getByText('Bağlı, 1 model')).toBeVisible({ timeout: 20_000 });
  await expect(button).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('acik.png') });
});

test('GitHub ve OpenRouter hesabıyla Orca içinden oturum açılır', async ({ page, context }, info) => {
  await context.route('https://giris.invalid/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Giriş</title>' }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Bağlantılar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Bağlantılar' });
  const copilot = dialog.getByRole('listitem').filter({ hasText: 'GitHub Copilot' });
  await copilot.getByRole('button', { name: 'GitHub Copilot: Oturum aç' }).click();
  await expect(copilot.getByText('Bağlı, 1 model')).toBeVisible({ timeout: 20_000 });

  await page.bringToFront();
  await dialog.getByLabel('Sağlayıcı').selectOption({ label: 'OpenRouter' });
  const button = dialog.getByRole('button', { name: 'OpenRouter: Oturum aç' });
  await button.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('openrouter.png') });
  const { violations } = await new AxeBuilder({ page }).include('dialog').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  const opened = context.waitForEvent('page');
  await button.click();
  const approval = await opened;
  await approval.getByRole('link', { name: 'Onayla' }).click();
  await expect(approval.getByText('Oturum açıldı')).toBeVisible();
  await page.bringToFront();
  const added = dialog.getByRole('listitem').filter({ hasText: 'OpenRouter' });
  await expect(added.getByText('Bağlı, 1 model')).toBeVisible({ timeout: 20_000 });
  await added.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('eklendi.png') });
});

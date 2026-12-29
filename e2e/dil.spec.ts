import { expect, test, type Page } from '@playwright/test';

/** Ekranda Türkçe harf taşıyan metinler. Dil seçiminin kendisi iki dillidir. */
const turkish = async (page: Page) => (await page.locator('body').innerText()).split('\n').filter((l) => /[ğüşıöçĞÜŞİÖÇ]/.test(l) && !['Türkçe', 'TürkçeEnglish'].includes(l.trim()));

test('dil ayarlardan İngilizce olur, arayüz ve simülasyon İngilizce sürer', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
  await page.getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await page.getByLabel('Dil / Language').selectOption('en');
  await page.getByRole('button', { name: 'Kaydet' }).click();

  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  const card = (name: string) => page.locator('.react-flow__node', { hasText: name });
  await expect(card('Orchestrator')).toBeVisible();
  await expect(card('Quality Manager')).toBeVisible();
  await page.screenshot({ path: info.outputPath('ana.png') });
  expect(await turkish(page)).toEqual([]);

  for (const name of ['Workflow', 'History', 'Connections', 'Settings']) {
    const button = page.getByRole('button', { name, exact: true }).or(page.getByRole('tab', { name, exact: true })).first();
    await button.click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: info.outputPath(`${name}.png`) });
    expect(await turkish(page), name).toEqual([]);
    await page.keyboard.press('Escape');
    if (name === 'Workflow' || name === 'History') await page.reload();
  }

  await page.getByRole('textbox').last().fill('Add a contact page');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByRole('textbox').last().fill('Yes');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByRole('button', { name: 'Approve the plan' }).click();
  await expect(page.getByTestId('approval')).toContainText('npm install zod', { timeout: 20_000 });
  await page.screenshot({ path: info.outputPath('is.png') });
  expect(await turkish(page)).toEqual([]);

  await card('Orchestrator').click();
  await page.getByRole('tab', { name: 'Context' }).click();
  await expect(page.getByText('System prompt')).toBeVisible();
  expect(await turkish(page)).toEqual([]);
});

import { expect, test, type Page } from '@playwright/test';

/** Ekranda Türkçe harf taşıyan metinler. */
const turkish = async (page: Page) => (await page.locator('body').innerText()).split('\n').filter((l) => /[ğüşıöçĞÜŞİÖÇ]/.test(l));

test('dil sağ üstten İngilizce olur, arayüz ve simülasyon İngilizce sürer', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
  const language = page.getByRole('group', { name: 'Dil / Language' });
  await expect(language.getByRole('button', { name: 'TR' })).toHaveAttribute('aria-pressed', 'true');
  await language.getByRole('button', { name: 'EN' }).click();

  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(language.getByRole('button', { name: 'EN' })).toHaveAttribute('aria-pressed', 'true');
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

  await language.getByRole('button', { name: 'TR' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
  await expect(card('Orkestratör')).toBeVisible();
});

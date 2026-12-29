import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

test('boş ekipten: keşif, onayla beliren ajanlar, senior mid junior piramidi', async ({ page }, info) => {
  const root = join(mkdtempSync(join(tmpdir(), 'orca keşif ')), 'Harcama Takibi');
  mkdirSync(root);
  writeFileSync(join(root, 'README.md'), 'Harcama\n');
  const nodes = page.locator('.react-flow__node');
  const node = (name: string) => page.locator('.react-flow__node').filter({ has: page.getByText(name, { exact: true }) });
  const shot = async (name: string) => { await page.waitForTimeout(700); await page.screenshot({ path: info.outputPath(`${name}.png`) }); };
  await page.goto('/');
  await page.getByRole('button', { name: 'Proje aç' }).click();
  await page.getByRole('textbox', { name: 'Klasör yolu' }).fill(root);
  await page.getByRole('button', { name: 'Bu klasörü aç' }).click();
  await expect(nodes).toHaveCount(1);
  const chat = page.getByRole('region', { name: 'Orkestratör sohbeti' });
  await chat.getByRole('button', { name: 'Git’i hazırla' }).click();
  await chat.getByRole('textbox').fill('Aylık harcama takibi yapacağım ve telefonda kullanacağım bir uygulama istiyorum');
  await shot('bos');
  await chat.getByRole('button', { name: 'Gönder' }).click();

  const approval = page.getByTestId('approval');
  await expect(approval).toContainText('Önce araştırma ve mimari');
  await expect(page.getByTestId('proposal')).toHaveCount(2);
  await shot('kesif-plani');
  await approval.getByRole('button', { name: 'Planı onayla' }).click();
  await expect(node('Araştırmacı')).toContainText('Çalışıyor');

  await expect(approval).toContainText('Plan hazır', { timeout: 20_000 });
  await expect(nodes).toHaveCount(10);
  await expect(page.getByTestId('proposal')).toHaveCount(7);
  await expect(page.locator('.edge-path')).toHaveCount(9);
  await shot('yapim-plani');
  await approval.getByRole('button', { name: 'Planı onayla' }).click();
  await expect(page.getByTestId('proposal')).toHaveCount(0);
  await expect(node('Senior Frontend')).toContainText('opus-5-6');
  await expect(node('Mid Frontend')).toContainText('sonnet-5-6');
  await expect(node('Junior Frontend 3')).toContainText('haiku-5-5');
  await shot('piramit');

  await expect(page.getByTestId('run-status')).toHaveText('Son onayı bekliyor', { timeout: 40_000 });
  await approval.getByRole('button', { name: 'Aktar' }).click();
  await expect(page.getByTestId('run-status')).toHaveText('Tamamlandı', { timeout: 20_000 });

  // Kıdem ayarlardan değişir, uygunsuz kıdem seçenekte çıkmaz.
  await node('Junior Frontend 3').getByRole('button').first().click();
  await page.getByRole('tab', { name: 'Ayarlar' }).click();
  await expect(page.getByLabel('Kıdem').getByRole('option')).toHaveText(['Junior']);
  await shot('kidem');
});

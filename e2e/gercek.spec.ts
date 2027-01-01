import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

test('gerçek projede iş: git hazırlığı, izin, inceleme, düzeltme ve aktarma', async ({ page }, info) => {
  const root = join(mkdtempSync(join(tmpdir(), 'orca gerçek ')), 'Mağaza');
  mkdirSync(join(root, 'src'), { recursive: true });
  const file = join(root, 'src', 'Sepet.ts');
  writeFileSync(file, "export const sepet = 'eski';\n");

  await page.goto('/');
  await page.getByRole('button', { name: 'Proje aç' }).click();
  await page.getByRole('textbox', { name: 'Klasör yolu' }).fill(root);
  await page.getByRole('button', { name: 'Bu klasörü aç' }).click();
  const chat = page.getByRole('region', { name: 'Orkestratör sohbeti' });
  const input = chat.getByRole('textbox');
  await expect(chat.getByText('Bu projede git yok')).toBeVisible();
  await expect(input).toBeDisabled();
  await page.screenshot({ path: info.outputPath('hazirlik.png') });
  await chat.getByRole('button', { name: 'Git’siz devam et' }).click();
  await expect(chat.getByText('Git’siz çalışıyor')).toBeVisible();
  await expect(input).toBeEnabled();
  await page.screenshot({ path: info.outputPath('gitsiz.png') });
  await chat.getByRole('button', { name: 'Git’e geç' }).click();
  await expect(chat.getByText('Git’siz çalışıyor')).toBeHidden();
  await chat.getByLabel('İşi yapacak').selectOption('Backend Geliştirici');
  await input.fill('birinci');
  await chat.getByRole('button', { name: 'Gönder' }).click();

  const approval = page.getByTestId('approval');
  await expect(approval).toContainText('npm test');
  await expect(approval).toContainText('Backend Geliştirici');
  await page.screenshot({ path: info.outputPath('izin.png') });
  await approval.getByRole('button', { name: 'Bu iş boyunca izin ver' }).click();
  await expect(page.getByTestId('run-status')).toHaveText('Son onayı bekliyor', { timeout: 30_000 });
  await expect(chat.getByText('Test izni: var')).toBeVisible();
  expect(readFileSync(file, 'utf8')).toContain('eski');

  await approval.getByRole('button', { name: 'Değişiklikleri gör' }).click();
  const change = page.getByRole('region', { name: 'src/Sepet.ts' });
  await expect(change).toContainText("+export const sepet = 'birinci';");
  await page.screenshot({ path: info.outputPath('degisiklik.png') });

  // Düzeltme, izin yeniden sorulmadan aynı işte sürer.
  await input.fill('ikinci');
  await chat.getByRole('button', { name: 'Gönder' }).click();
  await expect(change).toContainText("+export const sepet = 'ikinci';");
  await page.reload();
  await approval.getByRole('button', { name: 'Aktar', exact: true }).click();
  await expect(page.getByTestId('run-status')).toHaveText('Tamamlandı');
  expect(readFileSync(file, 'utf8')).toContain('ikinci');
  await expect(chat.getByText('dalına aktarıldı')).toBeVisible();

  // Commit edilmemiş değişiklik açık onay ister.
  writeFileSync(file, 'taslak\n');
  await expect(chat.getByText('commit edilmemiş')).toBeVisible();
  await expect(input).toBeDisabled();
  await chat.getByRole('checkbox').check();
  await expect(input).toBeEnabled();

  await page.getByRole('button', { name: 'Bağlantılar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Bağlantılar' });
  await dialog.getByLabel('Sağlayıcı').selectOption('EVREN');
  await expect(dialog.getByLabel('Adres')).toHaveValue('https://evren-llmapi.ssyz.org.tr/v1');
  await dialog.getByLabel('Sağlayıcı').selectOption('Özel API');
  await dialog.getByRole('button', { name: 'Ek başlık ekle' }).click();
  await dialog.getByRole('button', { name: 'Bağlan', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('ozel-api.png') });
});

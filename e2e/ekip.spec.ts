import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

test('gerçek projede ekip: plan onayı, paralel uzmanlar ve aktarma', async ({ page }, info) => {
  const root = join(mkdtempSync(join(tmpdir(), 'orca ekip ')), 'Mağaza');
  mkdirSync(root);
  writeFileSync(join(root, 'README.md'), 'Mağaza\n');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node kontrol.cjs' } }));
  writeFileSync(join(root, 'kontrol.cjs'), "const fs = require('fs'); if (fs.existsSync('src/backend.txt') && fs.readFileSync('src/backend.txt', 'utf8').includes('HATA')) { console.error('backend.txt hatalı'); process.exit(1); }");
  await page.goto('/');
  await page.getByRole('button', { name: 'Proje aç' }).click();
  await page.getByRole('textbox', { name: 'Klasör yolu' }).fill(root);
  await page.getByRole('button', { name: 'Bu klasörü aç' }).click();
  const chat = page.getByRole('region', { name: 'Orkestratör sohbeti' });
  await chat.getByRole('button', { name: 'Git’i hazırla' }).click();
  await chat.getByRole('textbox').fill('İletişim sayfası ekle');
  await chat.getByRole('button', { name: 'Gönder' }).click();

  const approval = page.getByTestId('approval');
  await expect(approval).toContainText('2. Yazılım Yöneticisi: Sayfanın uygulanması (1 bitince)');
  await expect(page.getByTestId('run-status')).toHaveText('Plan onayı bekliyor');
  await expect(page.locator('.react-flow__node', { hasText: 'Orkestratör' })).toContainText('Onay istiyor');
  await page.screenshot({ path: info.outputPath('plan.png') });
  await approval.getByRole('button', { name: 'Planı onayla' }).click();

  const node = (name: string) => page.locator('.react-flow__node', { hasText: name });
  await expect(node('UI/UX Tasarımcısı')).toContainText('Çalışıyor', { timeout: 30_000 });
  await expect(node('Tasarım Yöneticisi')).toContainText('Ekran tanımı inceleniyor', { timeout: 30_000 });
  await expect(node('Backend Geliştirici')).toContainText('Çalışıyor', { timeout: 30_000 });
  await expect(node('Frontend Geliştirici')).toContainText('Çalışıyor', { timeout: 30_000 });
  await page.screenshot({ path: info.outputPath('paralel.png') });

  // Bulunan komut bir kez onaylanır. Bilerek eklenen hata yakalanır ve backend'e döner.
  await expect(approval).toContainText('npm run test', { timeout: 20_000 });
  await expect(page.getByTestId('run-status')).toHaveText('Kalite kontrolünde');
  await page.screenshot({ path: info.outputPath('kontrol-onayi.png') });
  await approval.getByRole('button', { name: 'Düzenle' }).click();
  const dialog = page.getByRole('dialog', { name: 'Kontroller' });
  await expect(dialog.getByLabel('1. komut')).toHaveValue('npm run test');
  await page.screenshot({ path: info.outputPath('kontroller.png') });
  await dialog.getByRole('button', { name: 'Onayla ve kaydet' }).click();
  await expect(dialog).toBeHidden();
  await expect(node('Backend Geliştirici')).toContainText('Çalışıyor', { timeout: 20_000 });
  await page.screenshot({ path: info.outputPath('duzeltme.png') });
  await expect(page.getByTestId('run-status')).toHaveText('Son onayı bekliyor', { timeout: 30_000 });
  await expect(approval).toContainText('Kalite denetimi geçti.');
  await approval.getByRole('button', { name: 'Değişiklikleri gör' }).click();
  const quality = page.getByTestId('quality');
  await expect(quality).toContainText('Kalite denetimi geçti 2. tur');
  await expect(quality).toContainText('Kontrol yalnızca metin dosyalarına bakıyor.');
  expect(existsSync(join(root, 'src'))).toBe(false);
  await page.screenshot({ path: info.outputPath('son.png') });
  await approval.getByRole('button', { name: 'Aktar', exact: true }).click();
  await expect(page.getByTestId('run-status')).toHaveText('Tamamlandı');
  expect(readFileSync(join(root, 'src', 'backend.txt'), 'utf8')).toBe('backend\n');
  expect(readFileSync(join(root, 'src', 'frontend.txt'), 'utf8')).toBe('frontend\n');
});

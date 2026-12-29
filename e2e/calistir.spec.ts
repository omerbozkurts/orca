import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

test('proje Orca içinden çalıştırılır, açılır ve durdurulur', async ({ page, context }, info) => {
  const root = join(mkdtempSync(join(tmpdir(), 'orca çalıştır ')), 'Dükkan');
  mkdirSync(root);
  const server = "const s=require('http').createServer((q,r)=>r.setHeader('content-type','text/html; charset=utf-8').end('Dükkan açık'));s.listen(0,'127.0.0.1',()=>console.log('Hazır: http://127.0.0.1:'+s.address().port));";
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { baslat: 'node sunucu.js' } }));
  writeFileSync(join(root, 'sunucu.js'), server);

  await page.goto('/');
  await page.getByRole('button', { name: 'Proje aç' }).click();
  await page.getByRole('textbox', { name: 'Klasör yolu' }).fill(root);
  await page.getByRole('button', { name: 'Bu klasörü aç' }).click();
  const bar = page.getByTestId('launch');
  const run = bar.getByRole('button', { name: 'Çalıştır', exact: true });
  // Çalıştırılabilen projede düğme Orca mavisidir ve sol alt köşededir.
  await expect(run).toHaveClass(/btn-main/);
  const place = (await run.boundingBox())!;
  const view = page.viewportSize()!;
  expect(place.x).toBeLessThan(view.width / 4);
  expect(place.y).toBeGreaterThan(view.height * 0.8);
  await run.click();
  const dialog = page.getByRole('dialog', { name: 'Projeyi çalıştır' });
  await expect(dialog.getByLabel('Başlatma komutu')).toHaveValue('npm run baslat');
  await page.screenshot({ path: info.outputPath('onay.png') });
  await dialog.getByRole('button', { name: 'Çalıştır', exact: true }).click();
  await expect(dialog).toBeHidden();

  const link = bar.getByRole('link', { name: 'Siteyi aç' });
  await expect(link).toBeVisible({ timeout: 20_000 });
  expect(context.pages()).toHaveLength(1);
  await page.screenshot({ path: info.outputPath('calisiyor.png') });
  const [site] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await expect(site.locator('body')).toContainText('açık');
  await site.close();
  await bar.getByRole('button', { name: 'Projeyi durdur' }).click();
  await expect(run).toBeVisible();

  // Onaylanmış komut artık sorulmaz, hata olursa nedeni gösterilir.
  writeFileSync(join(root, 'sunucu.js'), "throw new Error('Veritabanı yok')");
  await run.click();
  await bar.getByRole('button', { name: 'Çalışmadı, nedenini gör' }).click({ timeout: 20_000 });
  await expect(dialog.getByLabel('Projenin çıktısı')).toContainText('Veritabanı yok');
  await page.screenshot({ path: info.outputPath('hata.png') });

  // Başlatma komutu bilinmeyen projede düğme koyu kalır.
  await page.keyboard.press('Escape');
  const empty = join(root, 'Boş');
  mkdirSync(empty);
  await page.getByRole('button', { name: 'Proje aç' }).click();
  await page.getByRole('textbox', { name: 'Klasör yolu' }).fill(empty);
  await page.getByRole('button', { name: 'Bu klasörü aç' }).click();
  await expect(page.getByRole('heading', { name: 'Boş' })).toBeVisible();
  await expect(run).toBeVisible();
  await expect(run).not.toHaveClass(/btn-main/);
  await page.screenshot({ path: info.outputPath('koyu.png') });
});

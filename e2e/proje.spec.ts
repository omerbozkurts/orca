import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

test('proje açılır, dosyalar canlı izlenir, ajana başka araçtan model seçilir', async ({ page }, info) => {
  const root = join(mkdtempSync(join(tmpdir(), 'orca proje ')), 'Mağaza Uygulaması');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'Sepet.ts'), 'export class Sepet {\n  ekle(urun: string) {\n    return urun;\n  }\n}\n');
  const models = createServer((req, res) => res.writeHead(req.url === '/v1/models' ? 200 : 404).end('{"data":[{"id":"qwen3-coder"}]}'));
  await new Promise<void>((r) => models.listen(0, '127.0.0.1', r));

  await page.goto('/');
  await page.getByRole('button', { name: 'Proje aç' }).click();
  await expect(page.getByRole('heading', { name: 'Hangi projede çalışalım?' })).toBeVisible();
  const picker = page.getByRole('region', { name: 'Klasör yolu' });
  await picker.getByRole('button', { name: 'C:\\', exact: true }).click();
  await picker.getByRole('button', { name: 'Users', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Klasör yolu' })).toHaveValue('C:\\Users');
  await picker.getByRole('button', { name: 'Bu klasörü aç' }).click();
  await expect(picker.getByRole('alert')).toContainText('çok geniş');
  await page.screenshot({ path: info.outputPath('secim.png') });
  await page.getByRole('textbox', { name: 'Klasör yolu' }).fill(root);
  await page.getByRole('button', { name: 'Bu klasörü aç' }).click();
  const tabs = page.getByTestId('project-tabs');
  await expect(tabs.getByRole('button', { name: 'Mağaza Uygulaması', exact: true })).toHaveAttribute('aria-current', 'page');

  // Yeni projede yalnızca orkestratör vardır, ekip elle de kurulabilir.
  await page.getByRole('tab', { name: 'Ekip' }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(1);
  await expect(page.getByText('Ekip henüz kurulmadı')).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath('bos-ekip.png') });
  await page.getByRole('button', { name: 'Ajan ekle' }).click();
  const add = page.getByRole('dialog');
  await add.getByRole('combobox', { name: 'Rol', exact: true }).selectOption({ label: 'Yazılım Yöneticisi' });
  await add.getByRole('button', { name: 'Ekle', exact: true }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(2);

  // Kod ekranı ve yapı listesi
  const file = (path: string) => page.locator(`[data-path="${path}"]`);
  await file('src').click();
  await file('src/Sepet.ts').click();
  await expect(page.locator('.cm-content')).toContainText('export class Sepet');
  await expect(page.getByRole('region', { name: 'Yapı' }).getByRole('button')).toHaveText(['Sepetsınıf', 'ekleyöntem']);

  // Diskteki değişiklik ağaca ve açık dosyaya yansır.
  await page.waitForTimeout(1200);
  writeFileSync(join(root, 'src', 'Sepet.ts'), 'export class Sepet {\n  bosalt() {\n  }\n}\n');
  writeFileSync(join(root, 'src', 'Odeme.ts'), '');
  await expect(file('src/Sepet.ts')).toHaveAttribute('data-mark', 'modified');
  await expect(file('src/Sepet.ts')).toHaveCSS('color', 'rgb(95, 211, 154)');
  await expect(file('src/Odeme.ts')).toHaveAttribute('data-mark', 'added');
  await expect(page.locator('.cm-content')).toContainText('bosalt');

  // Bağlantı ekle, yöneticiye o bağlantıdan model seç.
  await page.getByRole('button', { name: 'Bağlantılar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Bağlantılar' });
  await dialog.getByLabel('Sağlayıcı').selectOption('Özel API');
  await dialog.getByLabel('Ad', { exact: true }).fill('Yerel model');
  await dialog.getByLabel('Adres').fill('http://127.0.0.1:1/v1');
  await dialog.getByRole('button', { name: 'Bağlan', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('ulaşılamadı');
  await dialog.getByLabel('Adres').fill(`http://127.0.0.1:${(models.address() as AddressInfo).port}/v1`);
  await dialog.getByRole('button', { name: 'Bağlan', exact: true }).click();
  await expect(dialog.getByText('Bağlı, 1 model')).toBeVisible();

  // Seviye eşlemesi ve fiyat kaydedilir.
  await dialog.getByRole('button', { name: 'Yerel model: Seviyeler' }).click();
  await dialog.getByLabel('Hızlı').fill('qwen3-coder');
  await dialog.getByRole('button', { name: 'Fiyat ekle' }).click();
  await dialog.getByLabel('1. fiyatın modeli').fill('qwen3-coder');
  await dialog.getByLabel('1. fiyat, girdi').fill('0.3');
  await dialog.getByLabel('1. fiyat, çıktı').fill('1.2');
  await page.screenshot({ path: info.outputPath('seviyeler.png') });
  await dialog.getByRole('button', { name: 'Kaydet' }).click();
  await expect(dialog.getByRole('button', { name: 'Kaydet' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Yerel model: Seviyeler' }).click();
  await expect(dialog.getByLabel('Hızlı')).toHaveValue('qwen3-coder');
  await expect(dialog.getByLabel('1. fiyat, çıktı')).toHaveValue('1.2');
  await dialog.getByRole('button', { name: 'Kapat' }).click();

  await page.getByTestId('tree-Yazılım Yöneticisi').getByRole('button').first().click();
  await page.getByLabel('Yazılım Yöneticisi: Araç').selectOption('Yerel model');
  await page.getByLabel('Yazılım Yöneticisi: Model seç').selectOption('qwen3-coder');
  await expect(page.getByTestId('tree-Yazılım Yöneticisi').getByRole('button').first()).toContainText('Yerel model, qwen3-coder');
  await page.screenshot({ path: info.outputPath('kod.png') });
  await page.getByRole('tab', { name: 'Ekip' }).click();
  const node = (name: string) => page.locator('.react-flow__node', { hasText: name });
  await expect(node('Yazılım Yöneticisi')).toContainText('qwen3-coder');
  await expect(node('Orkestratör')).toContainText('opus-5-6');
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath('ekip.png') });

  // Yenilemede sekme ve seçim korunur, diğer projenin ajanı etkilenmez.
  await page.reload();
  await expect(node('Yazılım Yöneticisi')).toContainText('qwen3-coder');
  await tabs.getByRole('button', { name: 'web-sitem (örnek)', exact: true }).click();
  await expect(node('Yazılım Yöneticisi')).toContainText('opus-5-6');
  await page.getByRole('button', { name: 'Mağaza Uygulaması sekmesini kapat' }).click();
  await expect(tabs.getByRole('button', { name: 'Mağaza Uygulaması', exact: true })).toHaveCount(0);
  models.close();
});

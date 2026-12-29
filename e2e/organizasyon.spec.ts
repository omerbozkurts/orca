import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const open = async (page: Page, name: string) => {
  const root = join(mkdtempSync(join(tmpdir(), 'orca düzen ')), name);
  mkdirSync(root);
  writeFileSync(join(root, 'README.md'), `${name}\n`);
  await page.getByRole('button', { name: 'Proje aç' }).click();
  await page.getByRole('textbox', { name: 'Klasör yolu' }).fill(root);
  await page.getByRole('button', { name: 'Bu klasörü aç' }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(9);
};

test('ekip düzenlenir, eklenen rol sonraki işte kullanılır, kilitli model korunur', async ({ page }, info) => {
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
  const node = (name: string) => page.locator('.react-flow__node', { hasText: name });
  const dialog = page.getByRole('dialog');
  await page.goto('/');
  await open(page, 'Çiçekçi');

  await test.step('rol tanımla ve ajan ekle', async () => {
    await page.getByRole('button', { name: 'Roller', exact: true }).click();
    await dialog.getByRole('button', { name: 'Yeni rol tanımla' }).click();
    await dialog.getByLabel('Ad', { exact: true }).fill('SEO Uzmanı');
    await dialog.getByLabel('Talimat').fill('Sayfa başlıklarını düzelt.');
    await dialog.getByLabel('Model seviyesi').selectOption('fast');
    await dialog.getByTitle('Büyüteç').click();
    await shot('rol');
    await dialog.getByRole('button', { name: 'Rolü kaydet' }).click();
    await expect(dialog.getByRole('listitem')).toContainText('SEO Uzmanı');
    await dialog.getByRole('button', { name: 'Kapat' }).click();

    await page.getByRole('button', { name: 'Ajan ekle' }).click();
    await dialog.getByRole('combobox', { name: 'Rol', exact: true }).selectOption({ label: 'SEO Uzmanı' });
    await dialog.getByRole('combobox', { name: 'Yönetici', exact: true }).selectOption({ label: 'Tasarım Yöneticisi' });
    await shot('ajan-ekle');
    await dialog.getByRole('button', { name: 'Ekle', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(node('SEO Uzmanı')).toContainText('haiku-5-5');
  });

  await test.step('araya yönetici, sürükleyip taşıma ve daraltma', async () => {
    await page.getByRole('button', { name: 'Backend Geliştirici üstüne yönetici ekle' }).click();
    await dialog.getByRole('combobox', { name: 'Rol', exact: true }).selectOption({ label: 'Yazılım Yöneticisi' });
    await dialog.getByLabel('Ad', { exact: true }).fill('Arka Uç Lideri');
    await dialog.getByRole('button', { name: 'Ekle', exact: true }).click();
    await expect(node('Arka Uç Lideri')).toBeVisible();
    await page.waitForTimeout(400);

    const from = (await node('Frontend Geliştirici').boundingBox())!;
    const to = (await node('Arka Uç Lideri').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + 15);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y - 20, { steps: 4 });
    await page.mouse.move(to.x + to.width / 2, to.y + 20, { steps: 8 });
    await shot('surukle');
    await page.mouse.up();
    await node('Frontend Geliştirici').getByRole('button', { name: 'Frontend' }).click();
    await expect(page.getByRole('navigation', { name: 'Bağlı olduğu yöneticiler' })).toContainText('Arka Uç Lideri');
    await page.getByRole('tab', { name: 'Ayarlar' }).click();
    await expect(page.getByRole('button', { name: 'Yönetici kilidini aç' })).toBeVisible();
    await shot('ayarlar');

    // Kendi altındakine bağlanamaz, sunucu nedenini söyler.
    const boss = (await node('Yazılım Yöneticisi').first().boundingBox())!;
    const lead = (await node('Arka Uç Lideri').boundingBox())!;
    await page.mouse.move(boss.x + boss.width / 2, boss.y + 15);
    await page.mouse.down();
    await page.mouse.move(lead.x + lead.width / 2, lead.y + 20, { steps: 10 });
    await page.mouse.up();
    await expect(page.getByText('Yazılım Yöneticisi kendi altındaki birine bağlanamaz')).toBeVisible();
    await page.getByRole('status').getByRole('button', { name: 'Kapat' }).click();

    await page.getByRole('button', { name: 'Yazılım departmanını daralt' }).first().click();
    await expect(node('Backend Geliştirici')).toBeHidden();
    await shot('daraltilmis');
    await page.getByRole('button', { name: 'Yazılım departmanını aç' }).click();
    await expect(node('Backend Geliştirici')).toBeVisible();
  });

  await test.step('talimat, kilitli model ve plan', async () => {
    await page.getByLabel('Talimat', { exact: true }).fill('Erişilebilirliğe dikkat et.');
    await page.getByRole('button', { name: 'Kaydet' }).click();
    await expect(page.getByRole('button', { name: 'Talimat kilidini aç' })).toBeVisible();
    await node('UI/UX Tasarımcısı').getByRole('button', { name: 'UI/UX' }).click();
    await page.getByRole('tab', { name: 'Model' }).click();
    const model = page.getByLabel('UI/UX Tasarımcısı: Model seç');
    const manual = page.getByLabel('UI/UX Tasarımcısı: Model adını yaz');
    await expect(model.or(manual)).toBeEnabled();
    if (await model.isVisible()) await model.selectOption({ label: 'Elle yaz…' });
    await manual.fill('claude-haiku-5-5');
    await page.getByRole('button', { name: 'Kaydet' }).click();
    await expect(page.getByRole('button', { name: 'Model kilidini aç' })).toBeVisible();

    const chat = page.getByRole('region', { name: 'Orkestratör sohbeti' });
    await chat.getByRole('button', { name: 'Git’i hazırla' }).click();
    await chat.getByRole('textbox').fill('Rol önerisi: arama görünürlüğünü artır');
    await chat.getByRole('button', { name: 'Gönder' }).click();
    const approval = page.getByTestId('approval');
    await expect(approval).toContainText('1. UI/UX Tasarımcısı: Ekran tanımı');
    await expect(approval).toContainText('haiku-5-5, modeli sen kilitledin');
    await expect(approval).toContainText('opus-5-6, işin zorluğuna göre');
    await expect(approval).toContainText('Ekibe eklenecek: SEO Uzmanı 2, Yazılım Yöneticisi altında.');
    await expect(page.getByTestId('proposal')).toContainText('Arama görünürlüğü');
    await approval.getByLabel('Başlıklar: model seviyesi').selectOption('balanced');
    await expect(approval).toContainText('sonnet-5-6, sen seçtin');
    await approval.getByLabel('Bundan sonra gereken ajanları sormadan ekle').check();
    await page.waitForTimeout(400);
    await shot('plan');
    await approval.getByRole('button', { name: 'Planı onayla' }).click();
    await expect(node('SEO Uzmanı 2')).toContainText('sonnet-5-6Çalışıyor', { timeout: 30_000 });
    await expect(page.getByTestId('run-status')).toHaveText('Son onayı bekliyor', { timeout: 30_000 });
    await shot('son');
    await node('SEO Uzmanı 2').getByRole('button', { name: 'SEO Uzmanı 2' }).first().click();
    await page.getByRole('tab', { name: 'Görev' }).click();
    await expect(page.getByText('## Yaptığı iş')).toBeVisible();
    await shot('ajan-dosyasi');
    await approval.getByRole('button', { name: 'Aktar', exact: true }).click();
    await expect(page.getByTestId('run-status')).toHaveText('Tamamlandı');
    await node('Orkestratör').getByRole('button').first().click();
    await page.getByRole('tab', { name: 'Ayarlar' }).click();
    await expect(page.getByLabel('Gereken ajanları sormadan ekle')).toBeChecked();
    await page.getByLabel('İş başına bütçe').fill('2.5');
    await page.locator('form', { hasText: 'İş başına bütçe' }).getByRole('button', { name: 'Kaydet' }).click();
    await page.reload();
    await node('Orkestratör').getByRole('button').first().click();
    await page.getByRole('tab', { name: 'Ayarlar' }).click();
    await expect(page.getByLabel('İş başına bütçe')).toHaveValue('2.5');
    await shot('butce');
  });

  await test.step('departman ve şablon', async () => {
    await page.getByRole('button', { name: 'Departmanlar' }).click();
    await dialog.getByLabel('Departman adı').fill('Pazarlama');
    await dialog.getByRole('button', { name: 'Departman ekle' }).click();
    await expect(dialog.getByLabel('Pazarlama: Ad')).toHaveValue('Pazarlama');
    await shot('departmanlar');
    await dialog.getByRole('button', { name: 'Kapat' }).click();
    await page.getByRole('button', { name: 'Şablonlar' }).click();
    await dialog.getByLabel('Şablon adı').fill('Dükkân ekibi');
    await dialog.getByRole('button', { name: 'Bu ekibi kaydet' }).click();
    await expect(dialog.getByRole('listitem')).toContainText('12 ajan');
    await dialog.getByRole('button', { name: 'Kapat' }).click();

    await open(page, 'Kitapçı');
    await page.getByRole('button', { name: 'Şablonlar' }).click();
    await dialog.getByRole('button', { name: 'Uygula' }).click();
    await shot('sablon');
    await dialog.getByRole('button', { name: 'Ekibi değiştir' }).click();
    await expect(page.locator('.react-flow__node')).toHaveCount(12);
    await expect(node('UI/UX Tasarımcısı')).toContainText('haiku-5-5');
    await page.waitForTimeout(400);
    for (let i = 0; i < 4; i++) await page.getByRole('button', { name: /zoom out/i }).click();
    await page.waitForTimeout(400);
    await shot('uzak');
  });
});

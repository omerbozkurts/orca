import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const audit = async (page: Page, name: string) => {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).exclude('.react-flow__attribution').analyze();
  expect.soft(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${n.any[0]?.message ?? ''}`).join(' | ')}`), name).toEqual([]);
};

test('klavyeyle iş yürütülür, aksayan görev kurtarılır, geçmişten oynatılır', async ({ page }, info) => {
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
  const root = join(mkdtempSync(join(tmpdir(), 'orca olgun ')), 'Çiçekçi');
  mkdirSync(root);
  writeFileSync(join(root, 'aksa.txt'), 'x\n');
  const { keyboard } = page;
  const focused = page.locator(':focus');
  const node = (name: string) => page.locator('.react-flow__node', { hasText: name });
  await page.goto('/');

  await test.step('proje ve iş yalnızca klavyeyle başlar', async () => {
    await page.getByRole('button', { name: 'Proje aç' }).press('Enter');
    await page.getByRole('textbox', { name: 'Klasör yolu' }).fill(root);
    await page.getByRole('button', { name: 'Bu klasörü aç' }).press('Enter');
    await page.getByRole('button', { name: 'Git’i hazırla' }).press('Enter');
    await page.getByRole('region', { name: 'Orkestratör sohbeti' }).getByRole('textbox').fill('İletişim sayfası ekle');
    await keyboard.press('Enter');
    await page.getByRole('button', { name: 'Planı onayla' }).press('Enter');
  });

  await test.step('şemada ok tuşlarıyla gezilir', async () => {
    const card = (name: string) => page.locator('[data-agent]', { hasText: name });
    // Sekme tuşu şemada yalnızca bir karta uğrar.
    await expect(page.locator('[data-agent][tabindex="0"]')).toHaveCount(1);
    await card('Orkestratör').focus();
    await keyboard.press('ArrowDown');
    await expect(card('Yazılım Yöneticisi')).toBeFocused();
    await keyboard.press('ArrowDown');
    await keyboard.press('ArrowRight');
    await keyboard.press('ArrowUp');
    await keyboard.press('Home');
    await expect(card('Orkestratör')).toBeFocused();
    await keyboard.press('Enter');
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    await tab('Model').focus();
    await keyboard.press('End');
    await expect(page.getByRole('tablist', { name: 'Ajan ayrıntıları' }).getByRole('tab').last()).toBeFocused();
    await keyboard.press('ArrowRight');
    await expect(page.getByRole('tablist', { name: 'Ajan ayrıntıları' }).getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('düşen görevi yöneticisi yeniden dener, sessizlik bildirilir', async () => {
    await expect(page.getByText(/yeniden denenecek/)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/dakikadır yanıt vermiyor/)).toBeVisible({ timeout: 20_000 });
    await shot('sessiz');
  });

  await test.step('iş akışı panoda, listede ve zaman çizelgesinde izlenir', async () => {
    await page.getByRole('tab', { name: 'Ekip', exact: true }).focus();
    await keyboard.press('ArrowRight');
    const board = page.getByTestId('tasks');
    const panel = page.getByTestId('task-panel');
    // Kart görevi, ajanı ve planlanan zamanı ya da süreyi taşır.
    const done = board.getByRole('region', { name: 'Bitti' }).getByRole('button', { name: /^Ekran tanımı Sayfa tasarımı/ });
    await expect(done).toContainText('UI/UX Tasarımcısı');
    await expect(done).toContainText(/\d+ (sn|dk)/);
    await done.press('Enter');
    await expect(panel).toContainText('UI/UX Tasarımcısı');
    await expect(panel.getByText('Üst görevi')).toBeVisible();
    await shot('pano');
    await audit(page, 'pano');

    await board.getByRole('tab', { name: 'Pano' }).focus();
    await keyboard.press('ArrowRight');
    await board.getByRole('button', { name: /Sayfanın uygulanması/ }).press('Enter');
    await expect(panel.getByText('Beklediği')).toBeVisible();
    await expect(panel).toContainText(/Planlanan\d\d[:.]\d\d/);
    await shot('gorevler');
    await audit(page, 'görevler');
    await panel.getByRole('button', { name: 'Sayfa tasarımı', exact: true }).press('Enter');
    await expect(focused).toHaveText(/^Sayfa tasarımı/);
    await expect(panel.getByText('Bunu bekleyen')).toBeVisible();
    await board.getByLabel('Ajana göre süz').selectOption({ label: 'UI/UX Tasarımcısı' });
    await expect(board.getByRole('button', { name: /Sayfanın uygulanması/ })).toBeHidden();
    await board.getByLabel('Ajana göre süz').selectOption('');

    await board.getByRole('tab', { name: 'Zaman çizelgesi' }).press('Enter');
    await expect(board.getByRole('button', { name: /Sayfanın uygulanması/ })).toContainText('Planlanan');
    await shot('cizelge');
    await audit(page, 'çizelge');

    await board.getByLabel('Çalışma biçimi').selectOption('kanban');
    await board.getByLabel('Aynı anda yapılan görev sınırı').selectOption('5');
    await expect(board.getByLabel('Aynı anda yapılan görev sınırı')).toHaveValue('5');
    await panel.getByRole('button', { name: /ajanını göster/ }).press('Enter');
    await expect(page.getByRole('tablist', { name: 'Ajan ayrıntıları' })).toBeVisible();
  });

  await test.step('ayarlar açılır, kaydedilir ve odak geri döner', async () => {
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Ayarlar' });
    await expect(dialog.getByLabel('Kota dolunca başka modele geç')).toBeChecked();
    await dialog.getByLabel('Aynı anda çalışan ajan').fill('6');
    await shot('ayarlar');
    await audit(page, 'ayarlar');
    await keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Ayarlar', exact: true })).toBeFocused();
    await keyboard.press('Enter');
    await expect(dialog.getByLabel('Aynı anda çalışan ajan')).toHaveValue('6');
    await keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  await test.step('iş biter ve geçmişten oynatılır', async () => {
    await page.getByRole('button', { name: 'Aktar', exact: true }).press('Enter', { timeout: 30_000 });
    await expect(page.getByTestId('run-status')).toHaveText('Tamamlandı');
    await page.getByRole('tab', { name: 'Geçmiş' }).click();
    await expect(page.getByTestId('history').getByRole('listitem')).toContainText('Tamamlandı');
    await shot('gecmis');
    await audit(page, 'geçmiş');
    await page.getByRole('button', { name: 'İletişim sayfası ekle işini oynat' }).press('Enter');
    await expect(page.getByTestId('beam').first()).toBeAttached();
    await page.getByLabel('Oynatma hızı').selectOption('4');
    await expect(node('Frontend Geliştirici')).toContainText('Çalışıyor', { timeout: 20_000 });
    await shot('oynatma');
    const line = page.getByRole('slider', { name: 'Zaman çizgisi' });
    await line.press('End');
    await expect(page.getByTestId('replay-status')).toHaveText('Tamamlandı');
    await line.press('Home');
    await expect(page.getByTestId('replay-status')).toHaveText('Hazırlanıyor');
    await audit(page, 'oynatma');
    // Süren işin durumu tekrar oynatmadan etkilenmez.
    await expect(page.getByTestId('run-status')).toHaveText('Tamamlandı');
    await page.getByRole('button', { name: 'Geçmiş listesine dön' }).press('Enter');
    await expect(page.getByTestId('history')).toBeVisible();
  });

  await test.step('ekip ekranı iki temada da okunur', async () => {
    await page.getByRole('tab', { name: 'Ekip', exact: true }).click();
    await expect(node('Orkestratör')).toBeVisible();
    await page.waitForTimeout(800);
    await audit(page, 'koyu');
    await page.getByRole('button', { name: 'Temayı değiştir' }).press('Enter');
    await page.waitForTimeout(400);
    await audit(page, 'açık');
    await shot('acik');
  });
});

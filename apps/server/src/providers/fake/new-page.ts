import type { ArtifactRef } from '@orca/shared';
import type { Step, TaskSpec } from './steps.ts';

const wait = (ms: number): Step => ({ do: 'wait', ms });
const move = (task: string, ...events: Extract<Step, { do: 'move' }>['event'][]): Step[] =>
  events.map((event) => ({ do: 'move', task, event }));
const act = (task: string, text: string, tokens: number, ...uses: string[]): Step =>
  ({ do: 'act', task, text, tokens, uses });

const look = (task: string, path: string): Step => ({ do: 'file', task, path });
const write = (task: string, path: string, content: string): Step => ({ do: 'file', task, path, content });

/** Adımlar değişince artırılır: eski sürümle yarım kalan iş sürdürülemez. */
export const SCENARIO_VERSION = 2;

const managers: Record<string, string> = {
  'tasarim-y': 'orkestrator', 'yazilim-y': 'orkestrator', 'kalite-y': 'orkestrator',
  uiux: 'tasarim-y', backend: 'yazilim-y', frontend: 'yazilim-y', test: 'kalite-y', inceleyici: 'kalite-y',
};

/** Görevi açar; bağımlılığı varsa atamayı `begin` yapar. */
const open = (spec: TaskSpec): Step => ({ do: 'task', spec });
const begin = (spec: TaskSpec): Step[] => [
  { do: 'handoff', from: managers[spec.agent]!, to: spec.agent, kind: 'assign', task: spec.key, title: spec.title, summary: spec.goal },
  wait(1500),
  ...move(spec.key, 'dependencies_met', 'start'),
];
const deliver = (spec: TaskSpec, summary: string, artifact: Omit<ArtifactRef, 'id'>): Step[] => [
  ...move(spec.key, 'deliver'),
  { do: 'handoff', from: spec.agent, to: managers[spec.agent]!, kind: 'deliver', task: spec.key, title: `${spec.title}: teslim`, summary, artifact },
  wait(1500),
];
const deliverUp = (spec: TaskSpec, summary: string, artifact: Omit<ArtifactRef, 'id'>): Step[] => [
  { do: 'handoff', from: spec.agent, to: managers[spec.agent]!, kind: 'deliver', task: spec.key, title: `${spec.title}: teslim`, summary, artifact },
  wait(1500),
  ...move(spec.key, 'accept'),
];

const root: TaskSpec = { key: 'root', agent: 'orkestrator', parent: null, title: 'İsteği yönet', goal: 'Yeni sayfayı ekipçe tamamla', complexity: 4 };
const design: TaskSpec = {
  key: 'design', agent: 'tasarim-y', parent: 'root', title: 'Sayfa tasarımı', complexity: 3,
  goal: 'Yeni sayfanın yerleşimini ve durumlarını sitenin diline uygun tanımla.',
  criteria: ['Mobil ve masaüstü yerleşimi tanımlı', 'Boş, hata ve yükleniyor durumları var'],
};
const screen: TaskSpec = {
  key: 'screen', agent: 'uiux', parent: 'design', title: 'Ekran tanımı', complexity: 3,
  goal: 'Bileşenleri, boşlukları, renkleri ve durumları uygulanabilir ayrıntıda yaz.',
  criteria: ['Bileşen listesi tam', 'Renk ve boşluk değerleri yazılı'],
};
const build: TaskSpec = {
  key: 'build', agent: 'yazilim-y', parent: 'root', title: 'Tasarımı uygula', complexity: 4, dependsOn: ['design'],
  goal: 'Onaylı tasarımı backend ve frontend görevlerine böl, sonuçları birleştir.',
  criteria: ['Sayfa menüden açılıyor', 'Form kaydı sunucuya ulaşıyor'],
};
const api: TaskSpec = {
  key: 'api', agent: 'backend', parent: 'build', title: 'Form servisi', complexity: 3,
  goal: 'Sayfadaki form için doğrulamalı bir uç nokta yaz.',
  criteria: ['Geçersiz veri 400 döner', 'Başarılı kayıt 201 döner'],
};
const page: TaskSpec = {
  key: 'page', agent: 'frontend', parent: 'build', title: 'Sayfa arayüzü', complexity: 3,
  goal: 'Ekran tanımını bileşenlere dönüştür ve sayfayı menüye bağla.',
  criteria: ['Tasarımdaki bütün durumlar var', 'Klavyeyle kullanılabiliyor'],
};
const quality: TaskSpec = {
  key: 'quality', agent: 'kalite-y', parent: 'root', title: 'Bütünü doğrula', complexity: 3, dependsOn: ['build'],
  goal: 'Birleşen işi kesin kontroller ve inceleme ile doğrula.',
};
const tests: TaskSpec = { key: 'tests', agent: 'test', parent: 'quality', title: 'Testleri çalıştır', complexity: 2, goal: 'Sayfa akışını ve form hatalarını test et.' };
const review: TaskSpec = { key: 'review', agent: 'inceleyici', parent: 'quality', title: 'Kod incelemesi', complexity: 3, goal: 'Değişiklikleri doğruluk ve güvenlik açısından incele.' };
const fix: TaskSpec = { key: 'fix', agent: 'yazilim-y', parent: 'root', title: 'Kalite bulgusunu gider', complexity: 2, goal: 'Form hatası ekranda görünmüyor. Sorumluya düzelttir.' };
const fixPage: TaskSpec = {
  key: 'fix-page', agent: 'frontend', parent: 'fix', title: 'Form hatasını göster', complexity: 2,
  goal: 'Sunucu 400 döndüğünde hata metni ilgili alanın altında görünsün.', criteria: ['Hata metni alanla ilişkilendirilmiş'],
};
const retest: TaskSpec = { key: 'retest', agent: 'test', parent: 'quality', title: 'Yeniden kontrol', complexity: 1, goal: 'Düzeltmeyi ve bütün testleri doğrula.', dependsOn: ['fix'] };

/** Mimari belgesi bölüm 5.1'deki örnek. */
export const newPageScenario: readonly Step[] = [
  // Analiz ve plan
  { do: 'run', to: 'analyzing' },
  open(root), ...move('root', 'dependencies_met', 'start'),
  look('root', 'src'), act('root', 'Proje inceleniyor', 9_000, 'memory:CLAUDE.md'), wait(1800),
  { do: 'say', text: 'Sayfada ziyaretçinin dolduracağı bir form olacak mı? Yanıt vermezsen basit bir iletişim formu varsayacağım.' },
  { do: 'gate', kind: 'clarification', title: 'Sayfada form olacak mı?', detail: 'Sohbetten yanıtla veya varsayımla devam et.', task: 'root' },
  act('root', 'Ekip ve plan hazırlanıyor', 12_000, 'skill:is-planlama'), wait(1800),
  { do: 'say', text: 'Plan hazır. Önce Tasarım ekranı tanımlayacak, sonra Yazılım uygulayacak, en son Kalite doğrulayacak. 3 departman, 8 ajan çalışacak.' },
  { do: 'run', to: 'awaiting_plan_approval' },
  { do: 'gate', kind: 'plan', title: 'Planı onaylıyor musun?', detail: 'Tasarım → Yazılım → Kalite. Yöneticiler ve kod inceleyici güçlü seviyede, uzmanlar dengeli seviyede çalışır.' },
  { do: 'run', to: 'running' },

  // Tasarım
  open(design), open(build), open(quality),
  ...move('root', 'split'),
  ...begin(design),
  act('design', 'Tasarım işi bölünüyor', 7_000, 'skill:tasarim-inceleme'), wait(1400),
  open(screen), ...move('design', 'split'), ...begin(screen),
  look('screen', 'src/App.tsx'), act('screen', 'Mevcut sayfaların dili inceleniyor', 21_000, 'mcp:tarayici'), wait(1800),
  act('screen', 'Yerleşim ve bileşenler tanımlanıyor', 26_000, 'skill:arayuz-tasarimi'), wait(2000),
  write('screen', 'docs/ekran-tanimi.md', '# İletişim sayfası\n\n## Yerleşim\n\nTek sütun, en fazla 560 piksel.\n\n## Durumlar\n\n- Boş\n- Gönderiliyor\n- Hata\n- Gönderildi\n'),
  act('screen', 'Hata ve boş durumlar yazılıyor', 14_000), wait(1500),
  ...deliver(screen, 'Yerleşim, 6 bileşen, renk ve boşluk değerleri, 4 durum tanımlandı.', { kind: 'design', title: 'ekran-tanimi.md' }),
  act('design', 'Ekran tanımı inceleniyor', 8_000), wait(1500),
  ...move('screen', 'accept'), ...move('design', 'children_done'),
  ...deliverUp(design, 'Ekran tanımı ölçütleri karşılıyor, uygulamaya hazır.', { kind: 'design', title: 'Onaylı sayfa tasarımı' }),

  // Yazılım: iki uzman paralel
  ...begin(build),
  act('build', 'Teknik kararlar alınıyor', 11_000, 'skill:mimari-karar', 'memory:CLAUDE.md'), wait(1500),
  open(api), open(page), ...move('build', 'split'),
  { do: 'handoff', from: 'yazilim-y', to: 'backend', kind: 'assign', task: 'api', title: api.title, summary: api.goal },
  { do: 'handoff', from: 'yazilim-y', to: 'frontend', kind: 'assign', task: 'page', title: page.title, summary: page.goal },
  wait(1500),
  ...move('api', 'dependencies_met', 'start'), ...move('page', 'dependencies_met', 'start'),
  look('api', 'server'), act('api', 'Proje inceleniyor', 38_000, 'memory:CLAUDE.md'), wait(700),
  look('page', 'src'), act('page', 'Bileşen yapısı inceleniyor', 31_000, 'memory:CLAUDE.md'), wait(1500),
  write('api', 'server/IletisimServisi.ts', "export interface Mesaj {\n  ad: string;\n  metin: string;\n}\n\nexport function kaydet(mesaj: Mesaj) {\n  return { durum: 201, mesaj };\n}\n"),
  act('api', 'IletisimServisi.ts oluşturuluyor', 34_000, 'skill:api-tasarimi'), wait(800),
  write('page', 'src/IletisimFormu.tsx', "export function IletisimFormu() {\n  return (\n    <form>\n      <input name=\"ad\" />\n      <textarea name=\"metin\" />\n      <button>Gönder</button>\n    </form>\n  );\n}\n"),
  write('page', 'src/IletisimSayfasi.tsx', "import { IletisimFormu } from './IletisimFormu';\n\nexport function IletisimSayfasi() {\n  return (\n    <main>\n      <h1>İletişim</h1>\n      <IletisimFormu />\n    </main>\n  );\n}\n"),
  act('page', 'IletisimSayfasi.tsx oluşturuluyor', 29_000, 'skill:react-bilesen'), wait(1200),
  ...move('api', 'ask_approval'),
  { do: 'gate', kind: 'permission', title: 'npm install zod', detail: 'Form verisini doğrulamak için paket kurmak istiyor.', task: 'api', rejected: 'İzin verilmedi, doğrulama elle yazılıyor' },
  write('api', 'server/IletisimServisi.ts', "export interface Mesaj {\n  ad: string;\n  metin: string;\n}\n\nexport function dogrula(mesaj: Partial<Mesaj>): mesaj is Mesaj {\n  return Boolean(mesaj.ad?.trim() && mesaj.metin?.trim());\n}\n\nexport function kaydet(mesaj: Partial<Mesaj>) {\n  if (!dogrula(mesaj)) return { durum: 400 };\n  return { durum: 201, mesaj };\n}\n"),
  act('api', 'Form doğrulaması yazılıyor', 41_000), wait(900),
  write('page', 'src/Menu.tsx', "const links = [\n  { href: '/', label: 'Ana sayfa' },\n  { href: '/iletisim', label: 'İletişim' },\n];\n\nexport function Menu() {\n  return (\n    <nav>\n      {links.map((l) => <a key={l.href} href={l.href}>{l.label}</a>)}\n    </nav>\n  );\n}\n"),
  act('page', 'Menü bağlantısı ekleniyor', 18_000), wait(1400),
  act('api', 'Testler çalıştırılıyor', 22_000), wait(1400),
  ...deliver(api, 'POST /api/iletisim eklendi. Geçersiz veri 400, başarılı kayıt 201 dönüyor.', { kind: 'commit', title: 'Form servisi' }),
  act('page', 'Klavye kullanımı kontrol ediliyor', 12_000), wait(1200),
  ...deliver(page, 'Sayfa, form ve menü bağlantısı tamamlandı.', { kind: 'commit', title: 'Sayfa arayüzü' }),
  act('build', 'Teslimler inceleniyor', 16_000), wait(1500),
  ...move('api', 'accept'), ...move('page', 'accept'), ...move('build', 'children_done'),
  { do: 'run', to: 'integrating' },
  ...deliverUp(build, 'Backend ve frontend işi birleştirildi.', { kind: 'commit', title: 'Birleştirilmiş yazılım işi' }),

  // Kalite: bulgu çıkar, düzeltilir, yeniden kontrol edilir
  { do: 'run', to: 'quality' },
  ...begin(quality),
  act('quality', 'Kontrol planı hazırlanıyor', 8_000, 'skill:kalite-raporu'), wait(1200),
  open(tests), open(review), ...move('quality', 'split'),
  { do: 'handoff', from: 'kalite-y', to: 'test', kind: 'assign', task: 'tests', title: tests.title, summary: tests.goal },
  { do: 'handoff', from: 'kalite-y', to: 'inceleyici', kind: 'assign', task: 'review', title: review.title, summary: review.goal },
  wait(1500),
  ...move('tests', 'dependencies_met', 'start'), ...move('review', 'dependencies_met', 'start'),
  look('tests', 'src/IletisimFormu.tsx'), act('tests', 'Form hataları deneniyor', 24_000, 'mcp:tarayici', 'skill:test-yazimi'), wait(900),
  look('review', 'server/IletisimServisi.ts'), act('review', 'Değişiklikler inceleniyor', 33_000, 'skill:kod-inceleme', 'mcp:github'), wait(1800),
  ...deliver(review, 'Kod incelemesi temiz.', { kind: 'report', title: 'Kod incelemesi' }),
  ...deliver(tests, '14 testten 1 tanesi başarısız: form hatası ekranda görünmüyor.', { kind: 'test', title: 'Test sonucu: 13/14' }),
  ...move('tests', 'accept'), ...move('review', 'accept'),
  open(fix), open(retest),
  { do: 'handoff', from: 'kalite-y', to: 'yazilim-y', kind: 'revise', task: 'fix', title: 'Form hatası görünmüyor', summary: 'Sunucu 400 döndüğünde kullanıcı neyin yanlış olduğunu göremiyor.' },
  wait(3000),
  ...move('fix', 'dependencies_met', 'start'),
  act('fix', 'Bulgu sorumluya yönlendiriliyor', 5_000), wait(1000),
  open(fixPage), ...move('fix', 'split'), ...begin(fixPage),
  write('fix-page', 'src/IletisimFormu.tsx', "export function IletisimFormu({ hata }: { hata?: string }) {\n  return (\n    <form>\n      <input name=\"ad\" aria-describedby=\"ad-hata\" />\n      {hata && <p id=\"ad-hata\">{hata}</p>}\n      <textarea name=\"metin\" />\n      <button>Gönder</button>\n    </form>\n  );\n}\n"),
  act('fix-page', 'IletisimFormu.tsx düzenleniyor', 13_000), wait(1800),
  ...deliver(fixPage, 'Hata metni alanın altında gösteriliyor ve alanla ilişkilendirildi.', { kind: 'commit', title: 'Form hatası düzeltmesi' }),
  ...move('fix-page', 'accept'), ...move('fix', 'children_done'),
  { do: 'run', to: 'integrating' },
  ...deliverUp(fix, 'Bulgu giderildi, iş dalına birleştirildi.', { kind: 'commit', title: 'Düzeltme' }),
  { do: 'run', to: 'quality' },
  ...begin(retest),
  act('retest', 'Bütün testler çalıştırılıyor', 11_000), wait(1500),
  ...deliver(retest, '14 testin tamamı geçti.', { kind: 'test', title: 'Test sonucu: 14/14' }),
  ...move('retest', 'accept'), ...move('quality', 'children_done'),
  ...deliverUp(quality, 'Kesin kontroller ve inceleme geçti.', { kind: 'report', title: 'Kalite raporu' }),

  // Kapanış
  ...move('root', 'children_done'),
  { do: 'say', text: 'Sayfa hazır: iletişim formu, sunucu servisi ve menü bağlantısı eklendi. Kalite bir hata buldu, düzeltildi ve 14 testin tamamı geçti.' },
  { do: 'run', to: 'awaiting_final_approval' },
  { do: 'gate', kind: 'final', title: 'Değişiklikler projeye aktarılsın mı?', detail: 'Bu bir simülasyon. Kendi projelerindeki dosyalara dokunulmaz.' },
  ...move('root', 'accept'),
  { do: 'say', text: 'Simülasyon tamamlandı. Dosyalar yalnızca örnek projede yazılır, kendi projelerinde hiçbir dosya değişmez.' },
  { do: 'run', to: 'completed' },
];

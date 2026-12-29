import type { AgentKind, Permission, Role, RoleArea, RoleIcon, Tier } from '@orca/shared';

const role = (area: RoleArea, id: string, name: string, icon: RoleIcon, tier: Tier = 'balanced', permission: Permission = 'developer', kind: AgentKind = 'specialist'): Role =>
  ({ id, name, icon, kind, tier, instructions: '', permission, builtin: true, area });
const manager = (area: RoleArea, id: string, name: string, icon: RoleIcon = 'layers') => role(area, id, name, icon, 'strong', 'readonly', 'manager');

/** Hazır roller (mimari bölüm 4.5). Kullanıcının tanımladıkları veritabanındadır. */
export const roles: readonly Role[] = [
  manager('product', 'proje-y', 'Proje Yöneticisi', 'board'),
  manager('product', 'scrum-m', 'Scrum Master', 'cycle'),
  manager('software', 'yazilim-y', 'Yazılım Yöneticisi'),
  manager('design', 'tasarim-y', 'Tasarım Yöneticisi'),
  manager('quality', 'kalite-y', 'Kalite Yöneticisi'),
  manager('data', 'veri-y', 'Veri Platformu Yöneticisi'),
  manager('ops', 'altyapi-y', 'Altyapı Yöneticisi'),

  role('product', 'urun', 'Ürün Sahibi', 'target', 'strong'),
  role('product', 'analist', 'İş Analisti', 'target'),
  role('product', 'arastirmaci', 'Araştırmacı', 'search'),

  role('design', 'uiux', 'UI/UX Tasarımcısı', 'pen'),
  role('design', 'ux-arastirma', 'Kullanıcı Deneyimi Araştırmacısı', 'search', 'balanced', 'readonly'),
  role('design', 'marka', 'Marka ve Grafik Tasarımcısı', 'pen'),

  role('software', 'mimar', 'Sistem Mimarı', 'layers', 'strong'),
  role('software', 'backend', 'Backend Geliştirici', 'server'),
  role('software', 'frontend', 'Frontend Geliştirici', 'window'),
  role('software', 'fullstack', 'Full Stack Geliştirici', 'window'),
  role('software', 'mobil', 'Mobil Geliştirici', 'window'),
  role('software', 'masaustu', 'Masaüstü Geliştirici', 'window'),
  role('software', 'oyun', 'Oyun Geliştirici', 'window'),
  role('software', 'gomulu', 'Gömülü Yazılım Geliştirici', 'chip'),
  role('software', 'entegrasyon', 'Entegrasyon Geliştirici', 'server'),

  role('data', 'veritabani', 'Veritabanı Geliştirici', 'server'),
  role('data', 'veri-muh', 'Veri Mühendisi', 'chart'),
  role('data', 'veri-analist', 'Veri Analisti', 'chart'),
  role('data', 'yapay-zeka', 'Yapay Zekâ Mühendisi', 'chip', 'strong'),

  role('ops', 'devops', 'DevOps Geliştirici', 'cloud'),
  role('ops', 'bulut', 'Bulut Mühendisi', 'cloud'),
  role('ops', 'sre', 'Güvenilirlik Mühendisi (SRE)', 'cloud'),
  role('ops', 'surum', 'Sürüm Mühendisi', 'cycle'),
  role('ops', 'destek', 'Destek Mühendisi', 'search'),

  role('quality', 'test', 'Test Mühendisi', 'flask'),
  role('quality', 'otomasyon', 'Test Otomasyon Mühendisi', 'flask'),
  role('quality', 'performans', 'Performans Mühendisi', 'chart'),
  role('quality', 'inceleyici', 'Kod İnceleyici', 'search', 'strong', 'reviewer'),
  role('quality', 'guvenlik', 'Güvenlik İnceleyicisi', 'shield', 'strong', 'reviewer'),
  role('quality', 'erisilebilirlik', 'Erişilebilirlik Uzmanı', 'shield', 'balanced', 'reviewer'),
  role('quality', 'uyum', 'Gizlilik ve Uyum Uzmanı', 'shield', 'strong', 'reviewer'),

  role('docs', 'yazar', 'Teknik Yazar', 'text', 'fast'),
  role('docs', 'metin', 'Ürün Metni Yazarı', 'text', 'fast'),
  role('docs', 'yerellestirme', 'Çeviri ve Yerelleştirme Uzmanı', 'text', 'fast'),
  role('docs', 'icerik', 'İçerik ve SEO Uzmanı', 'text', 'fast'),
];

/** Ajan dosyasındaki görev tanımları. Burada olmayan rolde türünün genel tanımı yazılır. */
export const DUTIES: Record<string, string> = {
  'yazilim-y': 'Yazılım işini uzmanlara böler, teslimleri inceler ve birleştirir.',
  mimar: 'Mimariyi ve teknolojileri seçer, kararları docs/mimari.md dosyasına yazar.',
  arastirmaci: 'Benzer çözümleri ve teknolojileri araştırır, bulguları docs/arastirma.md dosyasına yazar.',
  backend: 'Sunucu tarafını, veri işlemlerini ve API uçlarını yazar.',
  frontend: 'Kullanıcının gördüğü ekranları ve etkileşimleri yazar.',
  uiux: 'Ekran akışlarını ve arayüz tasarımını hazırlar.',
  test: 'Testleri yazar ve işin beklendiği gibi çalıştığını denetler.',
  inceleyici: 'Kodu okur, hataları ve riskleri bildirir.',
  guvenlik: 'Güvenlik açıklarını arar ve bildirir.',
};

/** Keşif rolleri web'de araştırma yapabilir. Diğer ajanlar web'e çıkamaz. */
export const DISCOVERY_ROLES: readonly (string | null)[] = ['arastirmaci', 'mimar'];

const PRODUCT = { key: 'd-urun', name: 'Ürün ve Proje', color: '#c9a66b' };
/** Hazır yöneticinin departmanı. Yönetici ekibe ilk katıldığında açılır. */
export const DEPARTMENTS: Record<string, { key: string; name: string; color: string }> = {
  'proje-y': PRODUCT,
  'scrum-m': PRODUCT,
  'tasarim-y': { key: 'd-tasarim', name: 'Tasarım', color: '#d58fb0' },
  'yazilim-y': { key: 'd-yazilim', name: 'Yazılım', color: '#7fa8dc' },
  'kalite-y': { key: 'd-kalite', name: 'Kalite', color: '#8dbd9b' },
  'veri-y': { key: 'd-veri', name: 'Veri', color: '#a99bd6' },
  'altyapi-y': { key: 'd-altyapi', name: 'Altyapı', color: '#7dbcc0' },
};

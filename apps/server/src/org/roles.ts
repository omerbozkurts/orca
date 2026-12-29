import { lang, tx, type AgentKind, type Lang, type Permission, type Role, type RoleArea, type RoleIcon, type Tier } from '@orca/shared';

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

const ENGLISH: Record<string, string> = {
  orkestrator: 'Orchestrator', 'proje-y': 'Project Manager', 'scrum-m': 'Scrum Master', 'yazilim-y': 'Software Manager', 'tasarim-y': 'Design Manager',
  'kalite-y': 'Quality Manager', 'veri-y': 'Data Platform Manager', 'altyapi-y': 'Infrastructure Manager', urun: 'Product Owner',
  analist: 'Business Analyst', arastirmaci: 'Researcher', uiux: 'UI/UX Designer', 'ux-arastirma': 'User Experience Researcher',
  marka: 'Brand and Graphic Designer', mimar: 'System Architect', backend: 'Backend Developer', frontend: 'Frontend Developer',
  fullstack: 'Full Stack Developer', mobil: 'Mobile Developer', masaustu: 'Desktop Developer', oyun: 'Game Developer',
  gomulu: 'Embedded Software Developer', entegrasyon: 'Integration Developer', veritabani: 'Database Developer', 'veri-muh': 'Data Engineer',
  'veri-analist': 'Data Analyst', 'yapay-zeka': 'AI Engineer', devops: 'DevOps Developer', bulut: 'Cloud Engineer', sre: 'Reliability Engineer (SRE)',
  surum: 'Release Engineer', destek: 'Support Engineer', test: 'Test Engineer', otomasyon: 'Test Automation Engineer',
  performans: 'Performance Engineer', inceleyici: 'Code Reviewer', guvenlik: 'Security Reviewer', erisilebilirlik: 'Accessibility Specialist',
  uyum: 'Privacy and Compliance Specialist', yazar: 'Technical Writer', metin: 'Product Copywriter',
  yerellestirme: 'Translation and Localization Specialist', icerik: 'Content and SEO Specialist',
};
/** Hazır rolün veya orkestratörün verilen dildeki adı. */
export const roleName = (id: string | null, language: Lang) => (language === 'en' ? ENGLISH[id ?? ''] : id === 'orkestrator' ? 'Orkestratör' : roles.find((r) => r.id === id)?.name);
/** Hazır roller, adları kullanıcının dilinde. */
export const builtinRoles = (): Role[] => roles.map((r) => ({ ...r, name: roleName(r.id, lang())! }));

/** Ajan dosyasındaki görev tanımları. Burada olmayan rolde türünün genel tanımı yazılır. */
export const duties = (): Record<string, string> => ({
  'yazilim-y': tx('Yazılım işini uzmanlara böler, teslimleri inceler ve birleştirir.', 'Splits the software work among specialists, reviews what they deliver and merges it.'),
  mimar: tx('Mimariyi ve teknolojileri seçer, kararları docs/mimari.md dosyasına yazar.', 'Chooses the architecture and technologies and writes the decisions to docs/mimari.md.'),
  arastirmaci: tx('Benzer çözümleri ve teknolojileri araştırır, bulguları docs/arastirma.md dosyasına yazar.', 'Researches similar solutions and technologies and writes the findings to docs/arastirma.md.'),
  backend: tx('Sunucu tarafını, veri işlemlerini ve API uçlarını yazar.', 'Writes the server side, data operations and API endpoints.'),
  frontend: tx('Kullanıcının gördüğü ekranları ve etkileşimleri yazar.', 'Writes the screens and interactions the user sees.'),
  uiux: tx('Ekran akışlarını ve arayüz tasarımını hazırlar.', 'Prepares screen flows and interface design.'),
  test: tx('Testleri yazar ve işin beklendiği gibi çalıştığını denetler.', 'Writes tests and checks that the work behaves as expected.'),
  inceleyici: tx('Kodu okur, hataları ve riskleri bildirir.', 'Reads the code and reports bugs and risks.'),
  guvenlik: tx('Güvenlik açıklarını arar ve bildirir.', 'Looks for security vulnerabilities and reports them.'),
});

/** Keşif rolleri web'de araştırma yapabilir. Diğer ajanlar web'e çıkamaz. */
export const DISCOVERY_ROLES: readonly (string | null)[] = ['arastirmaci', 'mimar'];

const PRODUCT = { key: 'd-urun', name: { tr: 'Ürün ve Proje', en: 'Product and Project' }, color: '#c9a66b' };
/** Hazır yöneticinin departmanı. Yönetici ekibe ilk katıldığında açılır. */
export const DEPARTMENTS: Record<string, { key: string; name: Record<Lang, string>; color: string }> = {
  'proje-y': PRODUCT,
  'scrum-m': PRODUCT,
  'tasarim-y': { key: 'd-tasarim', name: { tr: 'Tasarım', en: 'Design' }, color: '#d58fb0' },
  'yazilim-y': { key: 'd-yazilim', name: { tr: 'Yazılım', en: 'Software' }, color: '#7fa8dc' },
  'kalite-y': { key: 'd-kalite', name: { tr: 'Kalite', en: 'Quality' }, color: '#8dbd9b' },
  'veri-y': { key: 'd-veri', name: { tr: 'Veri', en: 'Data' }, color: '#a99bd6' },
  'altyapi-y': { key: 'd-altyapi', name: { tr: 'Altyapı', en: 'Infrastructure' }, color: '#7dbcc0' },
};

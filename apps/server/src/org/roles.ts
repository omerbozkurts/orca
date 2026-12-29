import type { AgentKind, Permission, Role, Tier } from '@orca/shared';

const role = (id: string, name: string, icon: string, tier: Tier, permission: Permission = 'developer', kind: AgentKind = 'specialist'): Role =>
  ({ id, name, icon, kind, tier, instructions: '', permission, builtin: true });

/** Hazır roller (mimari bölüm 4.5). Kullanıcının tanımladıkları veritabanındadır. */
export const roles: readonly Role[] = [
  role('yazilim-y', 'Yazılım Yöneticisi', 'layers', 'strong', 'readonly', 'manager'),
  role('tasarim-y', 'Tasarım Yöneticisi', 'layers', 'strong', 'readonly', 'manager'),
  role('kalite-y', 'Kalite Yöneticisi', 'layers', 'strong', 'readonly', 'manager'),
  role('arastirmaci', 'Araştırmacı', 'search', 'balanced'),
  role('mimar', 'Sistem Mimarı', 'layers', 'strong'),
  role('backend', 'Backend Geliştirici', 'server', 'balanced'),
  role('frontend', 'Frontend Geliştirici', 'window', 'balanced'),
  role('mobil', 'Mobil Geliştirici', 'window', 'balanced'),
  role('veritabani', 'Veritabanı Geliştirici', 'server', 'balanced'),
  role('devops', 'DevOps Geliştirici', 'server', 'balanced'),
  role('uiux', 'UI/UX Tasarımcısı', 'pen', 'balanced'),
  role('test', 'Test Mühendisi', 'flask', 'balanced'),
  role('inceleyici', 'Kod İnceleyici', 'search', 'strong', 'reviewer'),
  role('guvenlik', 'Güvenlik İnceleyicisi', 'search', 'strong', 'reviewer'),
  role('yazar', 'Teknik Yazar', 'pen', 'fast'),
];

/** Keşif rolleri web'de araştırma yapabilir. Diğer ajanlar web'e çıkamaz. */
export const DISCOVERY_ROLES: readonly (string | null)[] = ['arastirmaci', 'mimar'];

/** Hazır yöneticinin departmanı. Yönetici ekibe ilk katıldığında açılır. */
export const DEPARTMENTS: Record<string, { key: string; name: string; color: string }> = {
  'tasarim-y': { key: 'd-tasarim', name: 'Tasarım', color: '#d58fb0' },
  'yazilim-y': { key: 'd-yazilim', name: 'Yazılım', color: '#7fa8dc' },
  'kalite-y': { key: 'd-kalite', name: 'Kalite', color: '#8dbd9b' },
};

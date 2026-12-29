import { Lang, setLang } from '@orca/shared';

const KEY = 'orca-lang';
// Metinler modüller yüklenirken seçilir, bu yüzden dil değişince sayfa yenilenir.
export const language = Lang.catch('tr').parse(globalThis.localStorage?.getItem(KEY));
setLang(language);
if (globalThis.document) document.documentElement.lang = language;

export function changeLanguage(next: Lang) {
  if (next === language) return;
  localStorage.setItem(KEY, next);
  location.reload();
}

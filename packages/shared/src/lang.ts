import { z } from 'zod';

export const Lang = z.enum(['tr', 'en']);
export type Lang = z.infer<typeof Lang>;

// Sunucu ve tarayıcı bu modülün ayrı kopyasını kullanır. Sunucu ayardan, tarayıcı kendi kaydından okur.
let current: Lang = 'tr';
export const lang = () => current;
export const setLang = (next: Lang) => { current = next; };

/** Kullanıcının dilindeki metin. Dil çalışırken değişebildiği için her kullanımda çağrılır, sabitte saklanmaz. */
export const tx = (tr: string, en: string) => (current === 'en' ? en : tr);
/** Tarih ve sayı biçimi. */
export const locale = () => tx('tr-TR', 'en-GB');

const URLS = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{1,5})?(?![\w:@-]|\.\w)(?:\/[^\s"'<>)\]]*)?/i;
const PORT = /\bport\w*\s*[:=]?\s*(\d{4,5})\b|\b(\d{4,5})\s+port/i;
const BUSY = /in use|EADDRINUSE|kullanılıyor|kullanımda/i;

/**
 * Çıktıda projenin yerel adresini arar, dış adresler alınmaz. `rank` ne kadar güvenilir olduğudur:
 * "Local:" satırı, düz adres, yalnızca port numarası.
 */
export function findAddress(text: string): { url: string; rank: number } | null {
  let best: { url: string; rank: number } | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (BUSY.test(line)) continue;
    const found = URLS.exec(line)?.[0].replace(/[.,;]+$/, '');
    const port = found ? undefined : PORT.exec(line)?.slice(1).find(Boolean);
    const url = found?.replace(/0\.0\.0\.0|\[::\]/, 'localhost') ?? (port && `http://localhost:${port}`);
    const rank = !found ? 1 : /\blocal\b\s*:/i.test(line) ? 3 : 2;
    if (url && URL.canParse(url) && rank > (best?.rank ?? 0)) best = { url, rank };
  }
  return best;
}

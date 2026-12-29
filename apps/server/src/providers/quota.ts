import { locale, tx } from '@orca/shared';
import { AppError } from '../errors.ts';

/** Bağlantının kotası, bakiyesi veya bütçesi doldu. Yeniden denemek işe yaramaz, yalnızca o bağlantı durur. */
export class QuotaError extends AppError {
  constructor(message: string) {
    super(429, message);
  }
}

/** Kullanıcının koyduğu bütçe sınırı. Başka bağlantıya geçilmez, karar kullanıcınındır. */
export class BudgetError extends QuotaError {}

/** `resetsAt` saniye cinsindendir. */
export function quotaText(resetsAt?: number | null) {
  if (!resetsAt || resetsAt * 1000 < Date.now()) return tx('kullanım sınırı doldu', 'usage limit reached');
  const at = new Date(resetsAt * 1000).toLocaleString(locale(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  return tx(`kullanım sınırı doldu, ${at} tarihinde yenilenir`, `usage limit reached, resets on ${at}`);
}

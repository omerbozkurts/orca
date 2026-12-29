import type { QualityReport } from '@orca/shared';

const STATUS = { passed: 'geçti', failed: 'başarısız', known: 'iş başlamadan önce de başarısızdı' };

/** Son onayda görünen özet. Yapılmayan denetim açıkça yazılır. */
export function reportText(r: QualityReport | null) {
  if (!r) return 'Kalite denetimi yapılmadı, aktarmadan önce incele.';
  const blocking = r.findings.filter((f) => f.severity !== 'low').length;
  const notes = r.findings.length - blocking;
  const seen = [blocking && `${blocking} açık sorun`, notes && `${notes} küçük not`].filter(Boolean).join(', ');
  return [
    { passed: 'Kalite denetimi geçti.', failed: 'Kalite denetimi geçmedi, açık sorunlar var.', incomplete: 'Yeni sorun bulunmadı ama denetim eksik.' }[r.result],
    r.checks.length ? r.checks.map((c) => `${c.name}: ${STATUS[c.status]}`).join('\n')
      : r.skipped ? 'Kontroller bu işte senin isteğinle çalıştırılmadı.' : 'Projede çalıştırılacak kontrol komutu yok.',
    ...(r.hasTests || r.skipped ? [] : ['Projede test yok.']),
    r.reviewed ? `İnceleme: ${seen || 'sorun bulunmadı'}` : 'İnceleme yapılmadı.',
  ].join('\n');
}

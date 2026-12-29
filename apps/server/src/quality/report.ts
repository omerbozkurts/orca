import { type QualityReport, tx } from '@orca/shared';

const status = () => ({ passed: tx('geçti', 'passed'), failed: tx('başarısız', 'failed'), known: tx('iş başlamadan önce de başarısızdı', 'was already failing before the run') });

/** Son onayda görünen özet. Yapılmayan denetim açıkça yazılır. */
export function reportText(r: QualityReport | null) {
  if (!r) return tx('Kalite denetimi yapılmadı, aktarmadan önce incele.', 'No quality review was done, check it before applying.');
  const blocking = r.findings.filter((f) => f.severity !== 'low').length;
  const notes = r.findings.length - blocking;
  const seen = [blocking && tx(`${blocking} açık sorun`, `${blocking} open ${blocking === 1 ? 'issue' : 'issues'}`), notes && tx(`${notes} küçük not`, `${notes} minor ${notes === 1 ? 'note' : 'notes'}`)].filter(Boolean).join(', ');
  return [
    { passed: tx('Kalite denetimi geçti.', 'Quality review passed.'), failed: tx('Kalite denetimi geçmedi, açık sorunlar var.', 'Quality review did not pass, there are open issues.'), incomplete: tx('Yeni sorun bulunmadı ama denetim eksik.', 'No new issues were found, but the review is incomplete.') }[r.result],
    r.checks.length ? r.checks.map((c) => `${c.name}: ${status()[c.status]}`).join('\n')
      : r.skipped ? tx('Kontroller bu işte senin isteğinle çalıştırılmadı.', 'Checks were not run for this run, at your request.') : tx('Projede çalıştırılacak kontrol komutu yok.', 'The project has no check commands to run.'),
    ...(r.hasTests || r.skipped ? [] : [tx('Projede test yok.', 'The project has no tests.')]),
    r.reviewed ? tx(`İnceleme: ${seen || 'sorun bulunmadı'}`, `Review: ${seen || 'no issues found'}`) : tx('İnceleme yapılmadı.', 'No review was done.'),
  ].join('\n');
}

import type { QualityReport } from '@orca/shared';
import { useStore } from '../store/workspace.ts';
import { tr } from '../tr.ts';

const tone = { passed: 'text-deliver', failed: 'text-danger', incomplete: 'text-revise', known: 'text-revise' };

/** Son kalite turunun sonucu: komut çıktıları ve bulgular. */
export function Quality({ report: r }: { report: QualityReport }) {
  const tasks = useStore((s) => s.view.tasks);
  return (
    <section aria-label={tr.quality} className="rounded-lg border border-line bg-surface p-3" data-testid="quality">
      <h3 className={`font-semibold ${tone[r.result]}`}>{tr.qualityResult[r.result]}{r.round > 1 && <span className="font-normal text-soft"> {tr.qualityRound(r.round)}</span>}</h3>
      <ul className="mt-2 space-y-1">
        {r.checks.map((c) => (
          <li key={c.command}>
            <details>
              <summary className="cursor-pointer">
                {c.name} <span className={tone[c.status]}>{tr.checkStatus[c.status]}</span> <span className="text-xs text-soft">{c.command}, {tr.seconds(c.ms)}</span>
              </summary>
              <pre tabIndex={0} aria-label={tr.checkOutput} role="region" className="mt-1 max-h-60 overflow-auto rounded bg-ground p-2 font-mono text-xs whitespace-pre-wrap">{c.output || tr.noOutput}</pre>
            </details>
          </li>
        ))}
        {r.checks.length === 0 && <li className="text-soft">{r.skipped ? tr.checksSkipped : tr.checksAbsent}</li>}
        {!r.hasTests && !r.skipped && <li className="text-soft">{tr.noTests}</li>}
        {!r.reviewed && <li className="text-soft">{tr.notReviewed}</li>}
      </ul>
      {r.findings.length > 0 && (
        <ul className="mt-3 space-y-2 border-t border-line pt-3">
          {r.findings.map((f, i) => (
            <li key={i}>
              <p><span className={`font-semibold ${f.severity === 'low' ? 'text-soft' : 'text-danger'}`}>{tr.severity[f.severity]}</span> {f.description}</p>
              <p className="text-xs text-soft">{[f.file && `${f.file}${f.line ? `:${f.line}` : ''}`, tasks[f.taskId]?.title].filter(Boolean).join(', ')}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

import { z } from 'zod';
import { tx } from './lang.ts';

const line = z.string().trim().max(500).refine((v) => !/[\r\n]/.test(v), { error: () => tx('Komut tek satır olmalı', 'The command must be a single line') });

/** Projenin onaylanmış kalite komutları. Komutları kullanıcı yazar veya onaylar, ajan değiştiremez. */
export const Checks = z.strictObject({
  /** Kontrol kopyasını hazırlar, ör. `npm ci`. Boş olabilir. */
  setup: line,
  /** Hazırlık, geliştiricilerin çalışma kopyalarında da yapılır. */
  prepareTasks: z.boolean().optional(),
  commands: z.array(z.strictObject({ name: z.string().trim().min(1).max(60), command: line.min(1) })).max(10),
});
export type Checks = z.infer<typeof Checks>;
export interface ProjectChecks { saved: Checks | null; detected: Checks }

export const CheckResult = z.object({
  name: z.string(),
  command: z.string(),
  /** `known`: işin başladığı commit'te de başarısızdı. */
  status: z.enum(['passed', 'failed', 'known']),
  /** Süre dolduysa null. */
  exitCode: z.number().nullable(),
  ms: z.number(),
  /** Çıktının sonu. */
  output: z.string(),
});
export type CheckResult = z.infer<typeof CheckResult>;

export const Severity = z.enum(['critical', 'high', 'medium', 'low']);
export type Severity = z.infer<typeof Severity>;
export const Finding = z.object({
  severity: Severity,
  file: z.string(),
  line: z.number().int().nullable(),
  description: z.string(),
  /** Düzeltmeden sorumlu görev. */
  taskId: z.string(),
});
export type Finding = z.infer<typeof Finding>;
/** Düşük önemli bulgu düzeltme başlatmaz, raporda not olur. */
export const isBlocking = (f: Pick<Finding, 'severity'>) => f.severity !== 'low';

export const QualityReport = z.object({
  round: z.number().int(),
  /** `incomplete`: yeni sorun yok ama denetimin bir kısmı yapılamadı. */
  result: z.enum(['passed', 'failed', 'incomplete']),
  checks: z.array(CheckResult),
  findings: z.array(Finding),
  reviewed: z.boolean(),
  hasTests: z.boolean(),
  /** Kullanıcı bu iş için kontrolleri reddetti. */
  skipped: z.boolean(),
});
export type QualityReport = z.infer<typeof QualityReport>;

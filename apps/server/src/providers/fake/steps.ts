import type { ApprovalKind, ArtifactRef, HandoffKind, RunStatus } from '@orca/shared';
import type { TaskEvent } from '../../engine/machines.ts';

export interface TaskSpec {
  key: string; agent: string; parent: string | null; title: string; goal: string;
  criteria?: string[]; dependsOn?: string[]; complexity: 1 | 2 | 3 | 4 | 5;
}

/** Senaryo veri olarak tutulur: kaldığı adım kaydedilir, duraklatma ve yeniden açılış buradan sürer. */
export type Step =
  | { do: 'wait'; ms: number }
  | { do: 'run'; to: RunStatus }
  | { do: 'say'; text: string }
  | { do: 'task'; spec: TaskSpec }
  | { do: 'move'; task: string; event: TaskEvent }
  | { do: 'act'; task: string; text: string; tokens: number; uses: string[] }
  /** `content` yoksa ajan yolu yalnızca inceliyordur. */
  | { do: 'file'; task: string; path: string; content?: string }
  | { do: 'handoff'; from: string; to: string; kind: HandoffKind; task: string; title: string; summary: string; artifact?: Omit<ArtifactRef, 'id'> }
  | { do: 'gate'; kind: ApprovalKind; title: string; detail: string; task?: string; rejected?: string };

import type { TaskStatus } from '@orca/shared';
import { tr } from '../tr.ts';
import { taskTone } from './task-data.ts';

export const TaskPill = ({ status }: { status: TaskStatus }) => <span className={`pill ${taskTone[status] ?? 'text-soft'}`}>{tr.taskStatus[status]}</span>;

import type { AgentModel } from './connections.ts';
import type { AgentContext } from './context.ts';
import { isRunOver, isTaskOver, type RunStatus, type TaskStatus } from './domain.ts';
import type { EventPayload, HandoffPayload, OrcaEvent } from './events.ts';
import type { QualityReport } from './quality.ts';

export interface TaskView extends EventPayload<'task.created'> {
  id: string;
  agentId: string;
  status: TaskStatus;
  startedAt: string | null;
  endedAt: string | null;
  plannedStart?: string;
  plannedEnd?: string;
}
export interface HandoffView extends HandoffPayload { eventId: string; ts: string; taskId: string | null }
export interface MessageView { id: string; agentId: string | null; author: 'user' | 'orchestrator'; content: string }
export interface ApprovalView extends EventPayload<'approval.requested'> { agentId: string | null }
export interface LogEntry { id: string; ts: string; agentId: string | null; text: string }

/** Arayüz durumu yalnızca olaylardan türetilir; yenileme ve tekrar oynatma aynı yolu kullanır. */
export interface RunView {
  run: { id: string; request: string; status: RunStatus; simulated: boolean } | null;
  tasks: Record<string, TaskView>;
  activity: Record<string, string>;
  models: Record<string, AgentModel>;
  /** Açık oturumun modeli. Görev için seçilen seviye, ajanın kendi modelinden farklı olabilir. */
  sessionModels: Record<string, string>;
  /** İnceleme, kontrol veya birleştirme yapan ajanlar. */
  busy: Record<string, true>;
  /** Uzun süredir olay göndermeyen oturumlar ve dakikası. */
  silent: Record<string, number>;
  /** Ekibin son değiştiği olay. Arayüz bunu görünce ekibi yeniden okur. */
  orgSeq: number;
  /** Ajanın son dokunduğu yol. */
  work: Record<string, string>;
  /** Son işte yapay zekânın değiştirdiği dosyalar. */
  aiFiles: Record<string, string>;
  usage: Record<string, { input: number; output: number; cost: number }>;
  /** Takvimin dayandığı geçmiş görev sayısı. Takvim yoksa null. */
  scheduleSamples: number | null;
  approvals: ApprovalView[];
  quality: QualityReport | null;
  messages: MessageView[];
  handoffs: HandoffView[];
  contexts: Record<string, AgentContext>;
  log: LogEntry[];
  lastSeq: number;
  /** Son olayın zamanı. */
  lastTs: string | null;
}

export const emptyRunView = (): RunView => ({
  run: null, tasks: {}, activity: {}, models: {}, sessionModels: {}, busy: {}, silent: {}, orgSeq: 0, work: {}, aiFiles: {}, usage: {}, scheduleSamples: null, approvals: [], quality: null, messages: [],
  handoffs: [], contexts: {}, log: [], lastSeq: 0, lastTs: null,
});

export function applyEvent(view: RunView, e: OrcaEvent): RunView {
  if (e.seq <= view.lastSeq) return view;
  const v: RunView = { ...view, lastSeq: e.seq, lastTs: e.ts };
  const log = (text: string) => {
    v.log = [...v.log, { id: e.id, ts: e.ts, agentId: e.agentId, text }];
  };

  if (e.agentId && view.silent[e.agentId] && e.type !== 'agent.updated' && e.type !== 'handoff.sent') {
    const { [e.agentId]: _, ...rest } = view.silent;
    v.silent = rest;
  }

  switch (e.type) {
    case 'run.created':
      return {
        ...emptyRunView(),
        contexts: view.contexts,
        models: view.models,
        orgSeq: view.orgSeq,
        lastSeq: e.seq,
        run: { id: e.runId!, request: e.payload.request, simulated: e.payload.simulated, status: 'draft' },
      };
    case 'run.status_changed':
      if (v.run) v.run = { ...v.run, status: e.payload.to };
      if (e.payload.to === 'paused' || isRunOver(e.payload.to)) {
        v.busy = {};
        v.silent = {};
      }
      break;
    case 'task.created':
      v.tasks = {
        ...v.tasks,
        [e.taskId!]: {
          ...e.payload, id: e.taskId!, agentId: e.agentId!, status: 'pending', startedAt: null, endedAt: null,
        },
      };
      break;
    case 'task.updated': {
      const task = v.tasks[e.taskId!];
      if (task) v.tasks = { ...v.tasks, [task.id]: { ...task, ...e.payload } };
      break;
    }
    case 'plan.scheduled': {
      const tasks = { ...v.tasks };
      for (const { taskId, start, end } of e.payload.tasks) if (tasks[taskId]) tasks[taskId] = { ...tasks[taskId], plannedStart: start, plannedEnd: end };
      v.tasks = tasks;
      v.scheduleSamples = e.payload.samples;
      break;
    }
    case 'task.status_changed': {
      const task = v.tasks[e.taskId!];
      if (!task) break;
      const { to } = e.payload;
      v.tasks = {
        ...v.tasks,
        [task.id]: {
          ...task,
          status: to,
          startedAt: task.startedAt ?? (to === 'running' ? e.ts : null),
          endedAt: isTaskOver(to) || to === 'failed' ? e.ts : null,
        },
      };
      if (to === 'failed') log(`${task.title}: başarısız oldu`);
      break;
    }
    case 'handoff.sent':
      v.handoffs = [...v.handoffs, { ...e.payload, eventId: e.id, ts: e.ts, taskId: e.taskId }];
      log(e.payload.title);
      break;
    case 'agent.created':
      v.orgSeq = e.seq;
      log(`${e.payload.name} ekibe katıldı`);
      break;
    case 'org.changed':
      v.orgSeq = e.seq;
      break;
    case 'agent.busy': {
      const others = Object.fromEntries(Object.entries(v.busy).filter(([id]) => id !== e.agentId)) as Record<string, true>;
      v.busy = e.payload.busy ? { ...others, [e.agentId!]: true } : others;
      v.activity = { ...v.activity, [e.agentId!]: e.payload.text };
      if (e.payload.busy) log(e.payload.text);
      break;
    }
    case 'agent.updated':
      v.models = { ...v.models, [e.agentId!]: e.payload };
      break;
    case 'file.activity':
      v.work = { ...v.work, [e.agentId!]: e.payload.path };
      if (e.payload.changed) v.aiFiles = { ...v.aiFiles, [e.payload.path]: e.agentId! };
      break;
    case 'session.activity':
      v.activity = { ...v.activity, [e.agentId!]: e.payload.text };
      log(e.payload.text);
      break;
    case 'session.message':
      v.messages = [...v.messages, { id: e.id, agentId: e.agentId, ...e.payload }];
      break;
    case 'session.usage': {
      const old = v.usage[e.agentId!] ?? { input: 0, output: 0, cost: 0 };
      v.usage = {
        ...v.usage,
        [e.agentId!]: {
          input: old.input + e.payload.inputTokens,
          output: old.output + e.payload.outputTokens,
          cost: old.cost + (e.payload.costUsd ?? 0),
        },
      };
      break;
    }
    case 'approval.requested':
      v.approvals = [...v.approvals, { ...e.payload, agentId: e.agentId }];
      break;
    case 'approval.resolved':
      v.approvals = v.approvals.filter((a) => a.approvalId !== e.payload.approvalId);
      break;
    case 'quality.reported':
      v.quality = e.payload;
      log(`Kalite denetimi: ${{ passed: 'geçti', failed: 'sorun bulundu', incomplete: 'eksik yapıldı' }[e.payload.result]}`);
      break;
    case 'context.updated':
      v.contexts = { ...v.contexts, [e.agentId!]: e.payload.context };
      if (e.payload.reason === 'auto_compact' || e.payload.reason === 'compact') log('Bağlam sıkıştırıldı');
      if (e.payload.reason === 'auto_clear' || e.payload.reason === 'clear') log('Bağlam temizlendi');
      break;
    case 'session.silent':
      v.silent = { ...v.silent, [e.agentId!]: e.payload.minutes };
      log(`${e.payload.minutes} dakikadır yanıt yok`);
      break;
    case 'session.started':
      v.sessionModels = { ...v.sessionModels, [e.agentId!]: e.payload.model };
      break;
    case 'session.ended': {
      const { [e.agentId!]: _, ...rest } = v.sessionModels;
      v.sessionModels = rest;
      break;
    }
  }
  return v;
}

const byAgent = new WeakMap<RunView['tasks'], Map<string, TaskView[]>>();
/** Kart sayısı arttığında her kartın bütün görevleri taramaması için görevler ajana göre bir kez gruplanır. */
function tasksOf(tasks: RunView['tasks'], agentId: string): TaskView[] {
  let groups = byAgent.get(tasks);
  if (!groups) byAgent.set(tasks, groups = Map.groupBy(Object.values(tasks), (t) => t.agentId));
  return groups.get(agentId) ?? [];
}

/** Şu an çalışan ajanların üzerinde olduğu yollar. */
export const activePaths = (v: RunView): Map<string, string> => new Map(
  Object.entries(v.work)
    .filter(([agentId]) => v.run?.status !== 'paused' && agentState(v, agentId).status === 'working')
    .map(([agentId, path]) => [path, agentId]));

export type AgentStatus = 'idle' | 'working' | 'waiting' | 'approval' | 'done' | 'failed';

export interface AgentState {
  status: AgentStatus;
  task: TaskView | null;
  text: string;
}

/** Ajanın kartta görünen durumu: önce açık görevi, yoksa son görevi belirler. */
export function agentState(v: RunView, agentId: string): AgentState {
  const mine = tasksOf(v.tasks, agentId);
  const open = mine.filter((t) => !isTaskOver(t.status));
  const task = open.find((t) => t.status !== 'pending' && t.status !== 'failed') ?? open.find((t) => t.status !== 'pending') ?? open[0] ?? mine.at(-1) ?? null;
  const activity = v.activity[agentId] ?? '';
  // Kalite inceleyicisi kendi görevi olmadan çalışır.
  if (!task) return v.busy[agentId] ? { status: 'working', task, text: activity } : { status: 'idle', task, text: '' };

  if (!isTaskOver(task.status) && v.approvals.some((a) => a.agentId === agentId)) return { status: 'approval', task, text: 'Onayın bekleniyor' };
  if (v.busy[agentId]) return { status: 'working', task, text: activity };
  if (v.silent[agentId] && task.status === 'running') return { status: 'working', task, text: `${v.silent[agentId]} dakikadır yanıt yok` };
  switch (task.status) {
    case 'done': return { status: 'done', task, text: 'Tamamlandı' };
    case 'failed': return { status: 'failed', task, text: v.run && !isRunOver(v.run.status) && v.run.status !== 'paused' ? 'Başarısız oldu, yöneticisi bakıyor' : 'Başarısız oldu' };
    case 'cancelled': return { status: 'idle', task, text: 'İptal edildi' };
    case 'waiting_approval': return { status: 'approval', task, text: 'Onayın bekleniyor' };
    case 'running':
    case 'revision': return { status: 'working', task, text: activity };
    case 'waiting_children': {
      const left = Object.values(v.tasks).filter((t) => t.parentId === task.id && !isTaskOver(t.status)).length;
      return { status: 'waiting', task, text: left ? `${left} alt görev bekleniyor` : activity };
    }
    case 'reviewing': return { status: 'waiting', task, text: 'Teslim inceleniyor' };
    case 'pending': return { status: 'waiting', task, text: 'Önceki görev bekleniyor' };
    case 'ready': return { status: 'waiting', task, text: 'Başlamak üzere' };
  }
}

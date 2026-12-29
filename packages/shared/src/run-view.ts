import type { AgentModel } from './connections.ts';
import type { AgentContext } from './context.ts';
import { isRunOver, isTaskOver, type RunStatus, type TaskStatus } from './domain.ts';
import type { EventPayload, HandoffPayload, OrcaEvent } from './events.ts';
import { tx } from './lang.ts';
import type { QualityReport } from './quality.ts';

export interface TaskView extends EventPayload<'task.created'> {
  id: string;
  agentId: string;
  status: TaskStatus;
  startedAt: string | null;
  endedAt: string | null;
  /** Biriken çalışma süresi. Süren dilim `workingSince` anında başlar; ajan beklerken veya iş dururken boştur. */
  workedMs: number;
  workingSince: string | null;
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

/** Görev süresini değiştirebilen olaylar. */
export const CLOCK_EVENTS: readonly OrcaEvent['type'][] = [
  'run.created', 'run.status_changed', 'task.created', 'task.status_changed', 'agent.busy', 'approval.requested', 'approval.resolved',
];

/** Yalnızca çalışılan süreyi sayar: iş durunca, ajan alt görev, inceleme veya onay beklerken sayaç durur. */
function clock(v: RunView, ts: string, until = ts): RunView['tasks'] {
  const live = !!v.run && v.run.status !== 'paused' && !isRunOver(v.run.status);
  const working = (t: TaskView) => live && !!t.startedAt && !t.endedAt && !v.approvals.some((a) => a.agentId === t.agentId)
    && (t.status === 'running' || t.status === 'revision' || (!!v.busy[t.agentId] && agentState(v, t.agentId).task?.id === t.id));
  const changed = Object.values(v.tasks).filter((t) => working(t) !== !!t.workingSince).map((t): TaskView => (t.workingSince
    ? { ...t, workedMs: workedMs(t, Date.parse(until)), workingSince: null } : { ...t, workingSince: ts }));
  return changed.length ? { ...v.tasks, ...Object.fromEntries(changed.map((t) => [t.id, t])) } : v.tasks;
}

/** Görevde `now` anına kadar çalışılan süre. */
export const workedMs = (t: TaskView, now: number) => t.workedMs + (t.workingSince ? Math.max(0, now - Date.parse(t.workingSince)) : 0);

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
          ...e.payload, id: e.taskId!, agentId: e.agentId!, status: 'pending', startedAt: null, endedAt: null, workedMs: 0, workingSince: null,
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
      if (to === 'failed') log(`${task.title}: ${tx('başarısız oldu', 'failed')}`);
      break;
    }
    case 'handoff.sent':
      v.handoffs = [...v.handoffs, { ...e.payload, eventId: e.id, ts: e.ts, taskId: e.taskId }];
      log(e.payload.title);
      break;
    case 'agent.created':
      v.orgSeq = e.seq;
      log(tx(`${e.payload.name} ekibe katıldı`, `${e.payload.name} joined the team`));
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
      log({
        passed: tx('Kalite denetimi: geçti', 'Quality check: passed'), failed: tx('Kalite denetimi: sorun bulundu', 'Quality check: problems found'),
        incomplete: tx('Kalite denetimi: eksik yapıldı', 'Quality check: incomplete'),
      }[e.payload.result]);
      break;
    case 'context.updated':
      v.contexts = { ...v.contexts, [e.agentId!]: e.payload.context };
      if (e.payload.reason === 'auto_compact' || e.payload.reason === 'compact') log(tx('Bağlam sıkıştırıldı', 'Context compacted'));
      if (e.payload.reason === 'auto_clear' || e.payload.reason === 'clear') log(tx('Bağlam temizlendi', 'Context cleared'));
      break;
    case 'session.silent':
      v.silent = { ...v.silent, [e.agentId!]: e.payload.minutes };
      log(tx(`${e.payload.minutes} dakikadır yanıt yok`, `No response for ${e.payload.minutes} min`));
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
  if (CLOCK_EVENTS.includes(e.type)) v.tasks = clock(v, e.ts, e.type === 'run.status_changed' ? e.payload.until : undefined);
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
  if (!task) {
    if (v.busy[agentId]) return { status: 'working', task, text: activity };
    const given = v.handoffs.findLast((h) => h.kind === 'deliver' && h.fromAgentId === agentId);
    return given ? { status: 'done', task, text: `${given.title}: ${given.summary}` } : { status: 'idle', task, text: '' };
  }

  if (!isTaskOver(task.status) && v.approvals.some((a) => a.agentId === agentId)) return { status: 'approval', task, text: tx('Onayın bekleniyor', 'Waiting for your approval') };
  if (v.busy[agentId]) return { status: 'working', task, text: activity };
  if (v.silent[agentId] && task.status === 'running') return { status: 'working', task, text: tx(`${v.silent[agentId]} dakikadır yanıt yok`, `No response for ${v.silent[agentId]} min`) };
  switch (task.status) {
    case 'done': return { status: 'done', task, text: tx('Tamamlandı', 'Completed') };
    case 'failed': return { status: 'failed', task, text: v.run && !isRunOver(v.run.status) && v.run.status !== 'paused' ? tx('Başarısız oldu, yöneticisi bakıyor', 'Failed, its manager is looking into it') : tx('Başarısız oldu', 'Failed') };
    case 'cancelled': return { status: 'idle', task, text: tx('İptal edildi', 'Cancelled') };
    case 'waiting_approval': return { status: 'approval', task, text: tx('Onayın bekleniyor', 'Waiting for your approval') };
    case 'running':
    case 'revision': return { status: 'working', task, text: activity };
    case 'waiting_children': {
      const left = Object.values(v.tasks).filter((t) => t.parentId === task.id && !isTaskOver(t.status)).length;
      return { status: 'waiting', task, text: left ? tx(`${left} alt görev bekleniyor`, `Waiting for ${left} subtask${left === 1 ? '' : 's'}`) : activity };
    }
    case 'reviewing': return { status: 'waiting', task, text: tx('Teslim inceleniyor', 'Delivery in review') };
    case 'pending': return { status: 'waiting', task, text: tx('Önceki görev bekleniyor', 'Waiting for an earlier task') };
    case 'ready': return { status: 'waiting', task, text: tx('Başlamak üzere', 'About to start') };
  }
}

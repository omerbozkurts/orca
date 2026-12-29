import { createContext, useContext } from 'react';
import { createStore, useStore as useZustand } from 'zustand';
import {
  applyEvent, emptyRunView, type Agent, type AgentContext, type FileChange, type HandoffView, type OrcaEvent, type RunHistory, type RunView,
  type ServerMessage,
} from '@orca/shared';
import { openSession } from '../api.ts';
import { advance, enqueue, routeBetween, type BeamQueues } from './beams.ts';

export interface HandoffCard { handoffs: HandoffView[]; x: number; y: number; pinned: boolean }

export type View = 'team' | 'tasks' | 'code' | 'changes' | 'history';
/** Geçmişten açılan iş. Kendi mağazası vardır, süren işe dokunmaz. */
export interface Replay { store: Store; history: RunHistory }
/** Ekibi düzenleyen pencereler. `above` doluysa yeni yönetici o ajanla yöneticisinin arasına girer. */
export type OrgDialog = { kind: 'agent'; managerId?: string; above?: string } | { kind: 'departments' | 'roles' | 'templates' };

const COLLAPSED = 'orca-collapsed';

interface State {
  view: RunView;
  connected: boolean;
  beams: BeamQueues;
  card: HandoffCard | null;
  selected: string | null;
  /** İş akışında seçili görev. Doluysa sağ panel onu gösterir. */
  task: string | null;
  error: string | null;
  /** Orca açıldığından beri diskte değişen dosyalar. */
  files: FileChange[];
  tab: View;
  code: Record<string, { open: string[]; active: string | null }>;
  dialog: OrgDialog | null;
  /** Şemada daraltılmış departmanlar. */
  collapsed: string[];
  managerOf: ReadonlyMap<string, string | null>;
  /** Şemada klavyeyle üzerinde durulan ajan. Sekme tuşu yalnızca ona uğrar. */
  cursor: string | null;
  replay: Replay | null;
  /** Tekrar oynatılan işte hiçbir şey değiştirilemez. */
  readOnly: boolean;
  setTab: (tab: View) => void;
  setDialog: (dialog: OrgDialog | null) => void;
  toggleDepartment: (id: string) => void;
  setTeam: (agents: Agent[]) => void;
  setCursor: (agentId: string | null) => void;
  /** Olayları sırayla uygular, aktarımları hüzme olarak oynatır. */
  feed: (events: OrcaEvent[]) => void;
  /** Durumu baştan kurar, hüzme oynatmaz. */
  rebuild: (events: OrcaEvent[]) => void;
  openFile: (projectId: string, path: string) => void;
  closeFile: (projectId: string, path: string) => void;
  select: (agentId: string | null) => void;
  setTask: (taskId: string | null) => void;
  endBeam: (edge: string, id: string) => void;
  showCard: (card: HandoffCard) => void;
  hideCard: (force?: boolean) => void;
  setError: (error: string | null) => void;
  connect: (projectId: string, afterSeq: number) => () => void;
}

type Moving = Pick<State, 'view' | 'beams' | 'card' | 'managerOf'>;
function step(s: Moving, event: OrcaEvent): Partial<Moving> {
  const view = applyEvent(s.view, event);
  if (event.type === 'run.created') return { view, beams: {}, card: null };
  if (event.type !== 'handoff.sent') return { view };
  const { fromAgentId, toAgentId } = event.payload;
  const route = routeBetween(fromAgentId, toAgentId, s.managerOf);
  return { view, beams: enqueue(s.beams, { id: event.id, handoffs: [view.handoffs.at(-1)!], route }) };
}

export type Store = ReturnType<typeof makeStore>;
export const makeStore = (readOnly = false) => createStore<State>((set, get) => ({
  view: emptyRunView(),
  connected: false,
  beams: {},
  card: null,
  selected: null,
  task: null,
  error: null,
  files: [],
  tab: 'team',
  code: {},
  dialog: null,
  collapsed: JSON.parse(localStorage.getItem(COLLAPSED) ?? '[]') as string[],
  managerOf: new Map(),
  cursor: null,
  replay: null,
  readOnly,
  setTab: (tab) => set({ tab }),
  setDialog: (dialog) => set({ dialog }),
  toggleDepartment: (id) => set((s) => {
    const collapsed = s.collapsed.includes(id) ? s.collapsed.filter((d) => d !== id) : [...s.collapsed, id];
    if (!readOnly) localStorage.setItem(COLLAPSED, JSON.stringify(collapsed));
    return { collapsed };
  }),
  setTeam: (agents) => set({ managerOf: new Map(agents.map((a) => [a.id, a.managerId])) }),
  setCursor: (cursor) => set({ cursor }),
  feed: (events) => set((s) => events.reduce<State>((at, e) => ({ ...at, ...step(at, e) }), s)),
  rebuild: (events) => set({ view: events.reduce(applyEvent, emptyRunView()), beams: {}, card: null }),
  openFile: (projectId, path) => set((s) => {
    const open = s.code[projectId]?.open ?? [];
    return { tab: 'code', code: { ...s.code, [projectId]: { open: open.includes(path) ? open : [...open, path], active: path } } };
  }),
  closeFile: (projectId, path) => set((s) => {
    const { open, active } = s.code[projectId] ?? { open: [], active: null };
    const rest = open.filter((p) => p !== path);
    const next = active === path ? rest[Math.min(open.indexOf(path), rest.length - 1)] ?? null : active;
    return { code: { ...s.code, [projectId]: { open: rest, active: next } } };
  }),
  select: (selected) => set({ selected, task: null }),
  setTask: (task) => set({ task }),
  endBeam: (edge, id) => set((s) => ({ beams: advance(s.beams, edge, id) })),
  showCard: (card) => set((s) => (s.card?.pinned && !card.pinned ? s : { card })),
  hideCard: (force) => set((s) => (s.card?.pinned && !force ? s : { card: null })),
  setError: (error) => set({ error }),

  connect: (projectId, afterSeq) => {
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    let historyEnd = Infinity;
    let history: OrcaEvent[] = [];
    set({ view: { ...emptyRunView(), lastSeq: afterSeq }, beams: {}, card: null, files: [], selected: null, task: null, connected: false, dialog: null, cursor: null, replay: null });

    const receive = (event: OrcaEvent) => {
      // Geçmiş tek seferde uygulanır ve hüzme oynatmaz.
      if (event.seq <= historyEnd) {
        history.push(event);
        if (event.seq < historyEnd) return;
        const batch = history;
        history = [];
        set((s) => ({ view: batch.reduce(applyEvent, s.view) }));
        return;
      }
      set((s) => step(s, event));
    };

    const retry = () => {
      if (closed) return;
      set({ connected: false });
      clearTimeout(timer);
      timer = setTimeout(() => void open(), 1500);
    };
    const open = async () => {
      try {
        await openSession();
      } catch {
        retry();
        return;
      }
      if (closed) return;
      const query = new URLSearchParams({ projectId, afterSeq: String(get().view.lastSeq) });
      socket = new WebSocket(`${location.origin.replace('http', 'ws')}/api/events?${query}`);
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(String(data)) as ServerMessage;
        if (message.type === 'event') return receive(message.event);
        if (message.type === 'files') return set({ files: message.changes });
        historyEnd = message.lastSeq;
        history = [];
        set({ connected: true });
      };
      socket.onclose = retry;
    };
    void open();

    return () => {
      closed = true;
      clearTimeout(timer);
      if (socket) socket.onclose = null;
      socket?.close();
    };
  },
}));

/** Süren işin mağazası. Şema, tekrar oynatmada aynı bileşenlerle başka bir mağazayı gösterir. */
export const live = makeStore();
export const StoreContext = createContext<Store>(live);
export const useStoreApi = () => useContext(StoreContext);
export const useStore = <T,>(selector: (s: State) => T): T => useZustand(useStoreApi(), selector);

/** Kullanıcı eylemlerini çalıştırır, hatayı ekranda gösterir. */
export async function act(action: () => Promise<unknown>) {
  try {
    await action();
    live.getState().setError(null);
  } catch (error) {
    live.getState().setError(error instanceof Error ? error.message : String(error));
  }
}

export const useAgentModel = (agent: Agent) => {
  const changed = useStore((s) => s.view.models[agent.id]);
  return { connectionId: changed?.connectionId ?? agent.connectionId, model: changed?.model ?? agent.model };
};

export const useAgentContext = (id: string, initial: AgentContext) => useStore((s) => s.view.contexts[id] ?? initial);

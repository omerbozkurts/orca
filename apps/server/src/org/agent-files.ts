import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEVEL_NAME, type Agent, type EventType, type TaskStatus } from '@orca/shared';
import type { AgentTask, Repository } from '../db/repository.ts';
import type { EventBus } from '../events/bus.ts';
import { DUTIES } from './roles.ts';

const MARK = '<!-- Bu dosyayı Orca yazar ve günceller, elle yapılan değişiklik kaybolur. -->';
const WATCHED: EventType[] = ['run.created', 'agent.created', 'agent.updated', 'org.changed', 'task.created', 'task.status_changed', 'task.updated', 'handoff.sent'];
const MAX_DONE = 30;
const STATUS: Partial<Record<TaskStatus, string>> = {
  pending: 'sırada, önceki işleri bekliyor', ready: 'başlamaya hazır', running: 'yapılıyor', waiting_approval: 'izin bekliyor',
  waiting_children: 'ekibinin işini bekliyor', reviewing: 'teslim edildi, inceleniyor', revision: 'düzeltiliyor', failed: 'başarısız oldu',
};
const KIND = { orchestrator: 'İşi planlar, ekibe dağıtır ve sonucu sunar. Kod yazmaz.', manager: 'İşi uzmanlarına böler, teslimleri inceler ve birleştirir. Kod yazmaz.', specialist: '' };
const PERMISSION = { developer: 'dosya değiştirebilir', reviewer: 'okur ve onaylı kontrolleri çalıştırır', readonly: 'yalnızca okur' };

const bullets = (items: string[], indent = '') => items.map((i) => `${indent}- ${i.replace(/\s*\n\s*/g, ' ')}`).join('\n');

const open = ({ packet, status }: AgentTask) => [`### ${packet.title}`, `Durum: ${STATUS[status] ?? status}`, packet.goal,
  packet.acceptanceCriteria.length ? `Kabul ölçütleri:\n${bullets(packet.acceptanceCriteria)}` : ''].filter(Boolean).join('\n\n');
const done = ({ packet, output }: AgentTask) => [`- **${packet.title}**: ${(output?.summary || 'özet yok').replace(/\s*\n\s*/g, ' ')}`,
  output?.openIssues?.length ? `  Eksik kalan:\n${bullets(output.openIssues, '  ')}` : ''].filter(Boolean).join('\n');

/** Ajanın görev tanımı, birimi, yapacağı ve yaptığı iş. Rolü devralan model işi buradan öğrenir. */
export function agentRecord(repo: Repository, id: string): string {
  const agent = repo.agent(id)!;
  const team = repo.agents(agent.projectId);
  const nameOf = (other: string | null) => team.find((a) => a.id === other)?.name;
  const reports = team.filter((a) => a.managerId === id).map((a) => a.name);
  const duty = DUTIES[agent.roleId ?? ''] ?? repo.customRoles().find((r) => r.id === agent.roleId)?.instructions ?? '';
  const tasks = repo.agentTasks(id);
  const current = tasks.filter((t) => t.status !== 'done' && t.status !== 'cancelled' && !t.over);
  const finished = tasks.filter((t) => t.status === 'done').slice(-MAX_DONE);
  const reviews = repo.agentReviews(id).slice(-MAX_DONE).map((r) => `- **${r.title}** (${r.request.replace(/\s+/g, ' ').slice(0, 80)}): ${r.summary.replace(/\s*\n\s*/g, ' ')}`);
  const connection = agent.connectionId ? repo.connection(agent.connectionId)?.label : undefined;
  return `${MARK}
# ${agent.name}

- Birim: ${repo.departments(agent.projectId).find((d) => d.id === agent.departmentId)?.name ?? 'yok'}
- Bağlı olduğu yönetici: ${nameOf(agent.managerId) ?? 'yok, ekibin başı'}
${reports.length ? `- Ekibi: ${reports.join(', ')}\n` : ''}${agent.level ? `- Kıdem: ${LEVEL_NAME[agent.level]}\n` : ''}- Model: ${agent.model}${connection ? ` (${connection})` : ''}
- Yetki: ${PERMISSION[agent.permission]}

## Görev tanımı

${[duty || KIND[agent.kind] || 'Rolüne uygun işleri yapar.', agent.instructions && agent.instructions !== duty ? `Kullanıcının talimatı: ${agent.instructions}` : ''].filter(Boolean).join('\n\n')}

## Yapacağı iş

${current.map(open).join('\n\n') || 'Bekleyen iş yok.'}

## Yaptığı iş

${[...finished.map(done), ...reviews].join('\n') || 'Henüz tamamlanan iş yok.'}
`;
}

const clean = (name: string) => name.replace(/[<>:"/\\|?*\p{Cc}]/gu, '-').replace(/[. ]+$/, '').slice(0, 80) || 'ajan';

/** Ajan kayıtlarını Orca'nın veri klasöründe Markdown olarak tutar. Projenin içine dosya eklenmez. */
export class AgentFiles {
  readonly #repo: Repository;
  readonly #root: string;
  readonly #onError: (error: unknown) => void;
  readonly #timers = new Map<string, NodeJS.Timeout>();
  readonly #stop: () => void;

  constructor(repo: Repository, bus: EventBus, root: string, onError: (error: unknown) => void) {
    this.#repo = repo;
    this.#root = root;
    this.#onError = onError;
    this.#stop = bus.subscribe((e) => { if (WATCHED.includes(e.type)) this.#later(e.projectId); });
  }

  /** Güncel içerik ve dosyanın yeri. */
  read(id: string) {
    const agent = this.#repo.agent(id)!;
    this.#write(agent.projectId);
    return { path: join(this.#folder(agent.projectId), this.#names(agent.projectId).get(id) ?? ''), content: agentRecord(this.#repo, id) };
  }

  /** Bekleyen yazımlar bitirilir. */
  close() {
    this.#stop();
    for (const [projectId, timer] of this.#timers) {
      clearTimeout(timer);
      this.#write(projectId);
    }
    this.#timers.clear();
  }

  /** Art arda gelen olaylar tek yazıma toplanır. */
  #later(projectId: string) {
    if (this.#timers.has(projectId)) return;
    const timer = setTimeout(() => {
      this.#timers.delete(projectId);
      this.#write(projectId);
    }, 1000);
    timer.unref();
    this.#timers.set(projectId, timer);
  }

  #folder(projectId: string) {
    return join(this.#root, `${clean(this.#repo.project(projectId)!.name)}-${clean(projectId).slice(0, 8)}`);
  }

  #names(projectId: string) {
    const taken = new Set<string>();
    return new Map(this.#repo.agents(projectId).map((a: Agent) => {
      let name = `${clean(a.name)}.md`;
      for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${clean(a.name)} (${i}).md`;
      taken.add(name.toLowerCase());
      return [a.id, name];
    }));
  }

  #write(projectId: string) {
    try {
      const folder = this.#folder(projectId);
      const names = this.#names(projectId);
      mkdirSync(folder, { recursive: true });
      for (const [id, name] of names) {
        const [path, text] = [join(folder, name), agentRecord(this.#repo, id)];
        if (!existsSync(path) || readFileSync(path, 'utf8') !== text) writeFileSync(path, text);
      }
      // Ekipten çıkan veya adı değişen ajanın eski dosyası kalkar. Orca'nın yazmadığı dosyaya dokunulmaz.
      const current = new Set([...names.values()].map((n) => n.toLowerCase()));
      for (const f of readdirSync(folder)) {
        if (f.endsWith('.md') && !current.has(f.toLowerCase()) && readFileSync(join(folder, f), 'utf8').startsWith(MARK)) rmSync(join(folder, f));
      }
    } catch (error) {
      this.#onError(error);
    }
  }
}

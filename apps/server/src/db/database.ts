import { DatabaseSync } from 'node:sqlite';

const migrations = [
  `
  CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT);
  CREATE TABLE departments (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
    parent_id TEXT REFERENCES departments(id), name TEXT NOT NULL, color TEXT NOT NULL);
  CREATE TABLE agents (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
    department_id TEXT REFERENCES departments(id), manager_id TEXT REFERENCES agents(id),
    name TEXT NOT NULL, icon TEXT NOT NULL, kind TEXT NOT NULL, tier TEXT NOT NULL,
    model TEXT NOT NULL, connection TEXT NOT NULL, context TEXT NOT NULL,
    position INTEGER NOT NULL, archived_at TEXT);
  CREATE TABLE runs (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), request TEXT NOT NULL,
    status TEXT NOT NULL, paused_from TEXT, cursor INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), parent_id TEXT REFERENCES tasks(id),
    agent_id TEXT NOT NULL REFERENCES agents(id), packet TEXT NOT NULL, status TEXT NOT NULL);
  CREATE TABLE task_dependencies (
    task_id TEXT NOT NULL REFERENCES tasks(id), depends_on_id TEXT NOT NULL REFERENCES tasks(id),
    PRIMARY KEY (task_id, depends_on_id));
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), agent_id TEXT NOT NULL REFERENCES agents(id),
    model TEXT NOT NULL, status TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE artifacts (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), kind TEXT NOT NULL, title TEXT NOT NULL);
  CREATE TABLE approvals (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), task_id TEXT REFERENCES tasks(id),
    kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL, status TEXT NOT NULL, decision TEXT);
  CREATE TABLE messages (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), author TEXT NOT NULL,
    content TEXT NOT NULL, ts TEXT NOT NULL);
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
    project_id TEXT NOT NULL REFERENCES projects(id), run_id TEXT REFERENCES runs(id),
    agent_id TEXT, task_id TEXT, type TEXT NOT NULL, payload TEXT NOT NULL, ts TEXT NOT NULL);
  CREATE INDEX events_project ON events(project_id, seq);
  CREATE INDEX tasks_run ON tasks(run_id);
  `,
  `
  CREATE TABLE connections (
    id TEXT PRIMARY KEY, provider TEXT NOT NULL, label TEXT NOT NULL, base_url TEXT,
    has_key INTEGER NOT NULL DEFAULT 0, builtin INTEGER NOT NULL DEFAULT 0);
  INSERT INTO connections (id, provider, label, builtin) VALUES
    ('claude', 'claude-code', 'Claude Code', 1), ('codex', 'codex', 'Codex', 1);
  ALTER TABLE agents ADD COLUMN connection_id TEXT REFERENCES connections(id);
  UPDATE agents SET connection_id = 'claude';
  ALTER TABLE agents DROP COLUMN connection;
  ALTER TABLE projects ADD COLUMN sample INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE projects ADD COLUMN opened_at TEXT;
  ALTER TABLE runs ADD COLUMN scenario_version INTEGER NOT NULL DEFAULT 1;
  `,
  `
  ALTER TABLE connections ADD COLUMN options TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE runs ADD COLUMN mode TEXT NOT NULL DEFAULT 'fake';
  ALTER TABLE runs ADD COLUMN base_commit TEXT;
  ALTER TABLE runs ADD COLUMN base_branch TEXT;
  ALTER TABLE runs ADD COLUMN worktree TEXT;
  ALTER TABLE sessions ADD COLUMN provider_ref TEXT;
  -- Örnek değerler yalnızca simülasyona aittir, gerçek projede döküm ilk oturumdan gelir.
  UPDATE agents SET context = json_set(context, '$.items', json('[]'), '$.messageTokens', 0) WHERE project_id <> 'demo';
  `,
  `
  ALTER TABLE tasks ADD COLUMN worktree TEXT;
  ALTER TABLE tasks ADD COLUMN revisions INTEGER NOT NULL DEFAULT 0;
  -- Ajana gönderilecek sıradaki istem. Oturum başarıyla bitince boşalır.
  ALTER TABLE tasks ADD COLUMN prompt TEXT;
  ALTER TABLE tasks ADD COLUMN interrupted INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE tasks ADD COLUMN output TEXT;
  ALTER TABLE tasks ADD COLUMN accepted INTEGER NOT NULL DEFAULT 0;
  UPDATE tasks SET interrupted = 1, prompt = json_extract(packet, '$.goal') WHERE status = 'running';
  `,
  `
  ALTER TABLE projects ADD COLUMN checks TEXT;
  ALTER TABLE runs ADD COLUMN quality TEXT;
  ALTER TABLE agents ADD COLUMN role_id TEXT;
  -- Ajan kimliği "proje:rol" biçimindedir, sonradan katılanlarda sekiz haneli ek bulunur.
  UPDATE agents SET role_id = substr(id, instr(id, ':') + 1);
  UPDATE agents SET role_id = substr(role_id, 1, length(role_id) - 9)
    WHERE role_id GLOB '*-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]';
  `,
  `
  -- Yalnızca kullanıcının tanımladığı roller. Hazır roller koddadır.
  CREATE TABLE roles (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL, kind TEXT NOT NULL, tier TEXT NOT NULL,
    instructions TEXT NOT NULL, permission TEXT NOT NULL);
  CREATE TABLE templates (id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL);
  ALTER TABLE projects ADD COLUMN auto_team INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE agents ADD COLUMN instructions TEXT NOT NULL DEFAULT '';
  ALTER TABLE agents ADD COLUMN permission TEXT NOT NULL DEFAULT 'developer';
  ALTER TABLE agents ADD COLUMN locked_fields TEXT NOT NULL DEFAULT '[]';
  UPDATE agents SET permission = 'readonly' WHERE kind <> 'specialist';
  UPDATE agents SET permission = 'reviewer' WHERE role_id IN ('inceleyici', 'guvenlik');
  -- Varsayılandan farklı modeli kullanıcı seçmiştir.
  UPDATE agents SET locked_fields = '["model"]' WHERE connection_id IS NOT 'claude' OR model <> CASE tier
    WHEN 'expert' THEN 'claude-fable-5-2' WHEN 'strong' THEN 'claude-opus-5-6'
    WHEN 'balanced' THEN 'claude-sonnet-5-6' ELSE 'claude-haiku-5-5' END;
  `,
  // 7: iş başına bütçe ve tahmini harcama
  `
  ALTER TABLE projects ADD COLUMN budget_usd REAL;
  ALTER TABLE runs ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0;
  `,
  // 8: uzmanın kıdemi
  `ALTER TABLE agents ADD COLUMN level TEXT;`,
  // 9: genel ayarlar, iş bazında olay okuma (geçmiş ve tekrar oynatma)
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE INDEX events_run ON events (run_id, seq);
  `,
  // 10: çalışma biçimi (serbest, Kanban, Scrum)
  `
  ALTER TABLE projects ADD COLUMN method TEXT NOT NULL DEFAULT 'free';
  ALTER TABLE projects ADD COLUMN wip_limit INTEGER NOT NULL DEFAULT 3;
  `,
  // 11: GitHub Copilot oturumu
  `INSERT INTO connections (id, provider, label, builtin) VALUES ('copilot', 'copilot', 'GitHub Copilot', 1);`,
  // 12: projeyi çalıştıran, kullanıcının onayladığı komut
  `ALTER TABLE projects ADD COLUMN launch TEXT;`,
];

export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let i = version; i < migrations.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(migrations[i]!);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return db;
}

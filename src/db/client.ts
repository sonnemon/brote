import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

const SCHEMA_VERSION = 2;

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('up', 'down')),
  unit TEXT NOT NULL,
  color TEXT NOT NULL,
  icon TEXT NOT NULL,
  start_value REAL NOT NULL,
  target_value REAL NOT NULL,
  deadline TEXT,
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'free')),
  reminder_weekday INTEGER,
  reminder_hour INTEGER,
  reminder_minute INTEGER,
  completed_at TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  dirty INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY NOT NULL,
  goal_id TEXT NOT NULL REFERENCES goals(id),
  value REAL NOT NULL,
  note TEXT,
  recorded_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  dirty INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_entries_goal ON entries(goal_id, recorded_at);

CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT
);
`;

/**
 * Metas anidadas: `parent_id` (meta principal), `kind` (cómo se mide), `template` (de qué plantilla
 * salió) y `weight` (peso dentro de su meta principal). Los ítems de las checklists van en `goal_items`.
 */
const SCHEMA_V2 = `
ALTER TABLE goals ADD COLUMN parent_id TEXT;
ALTER TABLE goals ADD COLUMN kind TEXT NOT NULL DEFAULT 'numeric'
  CHECK (kind IN ('numeric', 'checklist', 'milestone', 'composite'));
ALTER TABLE goals ADD COLUMN template TEXT;
ALTER TABLE goals ADD COLUMN weight REAL NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_goals_parent ON goals(parent_id);

CREATE TABLE IF NOT EXISTS goal_items (
  id TEXT PRIMARY KEY NOT NULL,
  goal_id TEXT NOT NULL,
  title TEXT NOT NULL,
  position REAL NOT NULL,
  done_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  dirty INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_goal_items_goal ON goal_items(goal_id, position);
`;

const MIGRATIONS = [SCHEMA_V1, SCHEMA_V2];

function migrate(database: SQLiteDatabase) {
  database.execSync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const row = database.getFirstSync<{ user_version: number }>('PRAGMA user_version');
  const version = row?.user_version ?? 0;
  if (version < SCHEMA_VERSION) {
    database.withTransactionSync(() => {
      for (let v = version; v < SCHEMA_VERSION; v++) database.execSync(MIGRATIONS[v]);
      database.execSync(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    });
  }
}

export const db = openDatabaseSync('orbe.db');
migrate(db);

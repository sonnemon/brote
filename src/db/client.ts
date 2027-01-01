import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import unitCatalog from '../data/units.json';
import { resolveUnitText } from '../lib/units';

const SCHEMA_VERSION = 3;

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

/**
 * Unidades: las metas guardan `unit_id` (id del catálogo o UUID de una unidad propia) en vez del texto.
 * Las unidades propias del usuario van en `custom_units` y se sincronizan como las metas.
 */
const SCHEMA_V3 = `
CREATE TABLE IF NOT EXISTS custom_units (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  dirty INTEGER NOT NULL DEFAULT 1
);

ALTER TABLE goals ADD COLUMN unit_id TEXT NOT NULL DEFAULT '';
`;

/**
 * El texto viejo pasa a una unidad: la del catálogo si coincide, si no una propia con id fijo (el mismo
 * que calcula brote-api al migrar, así no se duplica). Las metas no se marcan para subir: el servidor
 * hace la misma conversión.
 */
function migrateUnitText(database: SQLiteDatabase) {
  const now = new Date().toISOString();
  const rows = database.getAllSync<{ unit: string }>('SELECT DISTINCT unit FROM goals');
  for (const { unit } of rows) {
    const resolved = unit.trim() === '' ? ({ kind: 'general', id: 'percent' } as const) : resolveUnitText(unit, unitCatalog);
    if (resolved.kind === 'custom') {
      database.runSync(
        `INSERT INTO custom_units (id, name, created_at, updated_at, dirty) VALUES (?, ?, ?, ?, 1)
         ON CONFLICT(id) DO NOTHING`,
        resolved.id,
        resolved.name,
        now,
        now,
      );
    }
    database.runSync('UPDATE goals SET unit_id = ? WHERE unit = ?', resolved.id, unit);
  }
  database.execSync('ALTER TABLE goals DROP COLUMN unit');
}

const MIGRATIONS: (string | ((database: SQLiteDatabase) => void))[] = [
  SCHEMA_V1,
  SCHEMA_V2,
  (database) => {
    database.execSync(SCHEMA_V3);
    migrateUnitText(database);
  },
];

function migrate(database: SQLiteDatabase) {
  database.execSync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const row = database.getFirstSync<{ user_version: number }>('PRAGMA user_version');
  const version = row?.user_version ?? 0;
  if (version < SCHEMA_VERSION) {
    database.withTransactionSync(() => {
      for (let v = version; v < SCHEMA_VERSION; v++) {
        const step = MIGRATIONS[v];
        if (typeof step === 'string') database.execSync(step);
        else step(database);
      }
      database.execSync(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    });
  }
}

export const db = openDatabaseSync('orbe.db');
migrate(db);

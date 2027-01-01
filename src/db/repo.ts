import { randomUUID } from 'expo-crypto';

import type { NewGoalInput } from '@/lib/goalDraft';
import type { GoalUpdate } from '@/lib/goalEdit';
import { ancestorsOf, measureGoals, type GoalKind, type GoalTemplate, type ProgressItem } from '@/lib/nesting';
import { isCompleted, type Direction, type EntryPoint, type Frequency } from '@/lib/progress';

import { db } from './client';

export type Goal = {
  id: string;
  name: string;
  direction: Direction;
  /** Id de la unidad del catálogo (kg, pen…) o UUID de una unidad propia (custom_units). */
  unit_id: string;
  color: string;
  icon: string;
  start_value: number;
  target_value: number;
  deadline: string | null;
  frequency: Frequency;
  reminder_weekday: number | null;
  reminder_hour: number | null;
  reminder_minute: number | null;
  completed_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  /** Meta principal; null si cuelga directo del usuario. */
  parent_id: string | null;
  kind: GoalKind;
  template: GoalTemplate;
  weight: number;
};

export type GoalItem = {
  id: string;
  goal_id: string;
  title: string;
  position: number;
  done_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Entry = {
  id: string;
  goal_id: string;
  value: number;
  note: string | null;
  recorded_at: string;
  created_at: string;
  updated_at: string;
};

export type NewEntryInput = {
  goal_id: string;
  value: number;
  note: string | null;
  recorded_at: string;
};

/** Todas las metas vigentes, incluidas las archivadas. */
export function selectGoals(): Goal[] {
  return db.getAllSync<Goal>('SELECT * FROM goals WHERE deleted_at IS NULL ORDER BY created_at DESC');
}

/** Registros vigentes, del más reciente al más antiguo. */
export function selectEntries(): Entry[] {
  return db.getAllSync<Entry>(
    'SELECT * FROM entries WHERE deleted_at IS NULL ORDER BY recorded_at DESC, created_at DESC',
  );
}

/** Ítems vigentes de las checklists, en orden. */
export function selectItems(): GoalItem[] {
  return db.getAllSync<GoalItem>('SELECT * FROM goal_items WHERE deleted_at IS NULL ORDER BY position, created_at');
}

function insertEntry(input: NewEntryInput, now: string) {
  db.runSync(
    `INSERT INTO entries (id, goal_id, value, note, recorded_at, created_at, updated_at, dirty)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
    randomUUID(),
    input.goal_id,
    input.value,
    input.note,
    input.recorded_at,
    now,
    now,
  );
}

function groupBy<T extends { goal_id: string }>(rows: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.goal_id);
    if (list) list.push(row);
    else map.set(row.goal_id, [row]);
  }
  return map;
}

/**
 * Alinea `completed_at` con el progreso de la meta y de sus metas principales, y avisa si `goalId`
 * acaba de cumplirse. Una meta numérica solo vuelve a estar activa al redefinirla (`allowReset`); las
 * checklists, los hitos y las metas principales siguen su progreso en ambos sentidos.
 */
function syncCompletion(goalId: string, now: string, allowReset = false): boolean {
  const goals = db.getAllSync<Goal>('SELECT * FROM goals WHERE deleted_at IS NULL');
  const byId = new Map(goals.map((goal) => [goal.id, goal]));
  const entries = db.getAllSync<EntryPoint & { goal_id: string }>(
    'SELECT goal_id, value, recorded_at, created_at FROM entries WHERE deleted_at IS NULL',
  );
  const items = db.getAllSync<ProgressItem>('SELECT goal_id, done_at FROM goal_items WHERE deleted_at IS NULL');
  const measures = measureGoals(goals, groupBy(entries), groupBy(items));

  let justCompleted = false;
  const chain = [goalId, ...ancestorsOf(goalId, (id) => byId.get(id)?.parent_id ?? null)];
  for (const id of chain) {
    const goal = byId.get(id);
    const measure = measures.get(id);
    if (!goal || !measure) continue;
    const done = isCompleted(measure.progress);
    if (done && !goal.completed_at) {
      db.runSync('UPDATE goals SET completed_at = ?, updated_at = ?, dirty = 1 WHERE id = ?', now, now, id);
      if (id === goalId) justCompleted = true;
    } else if (!done && goal.completed_at && (allowReset || goal.kind !== 'numeric')) {
      db.runSync('UPDATE goals SET completed_at = NULL, updated_at = ?, dirty = 1 WHERE id = ?', now, id);
    }
  }
  return justCompleted;
}

function insertItemRow(goalId: string, title: string, position: number, now: string) {
  db.runSync(
    `INSERT INTO goal_items (id, goal_id, title, position, created_at, updated_at, dirty) VALUES (?, ?, ?, ?, ?, ?, 1)`,
    randomUUID(),
    goalId,
    title,
    position,
    now,
    now,
  );
}

/**
 * En una checklist el objetivo es la cantidad de ítems. Además deja un registro con los ítems hechos,
 * para que la racha y el gráfico funcionen igual que en cualquier meta.
 */
function syncChecklist(goalId: string, now: string, recordEntry: boolean) {
  const counts = db.getFirstSync<{ total: number; done: number }>(
    `SELECT COUNT(*) AS total, COUNT(done_at) AS done FROM goal_items WHERE goal_id = ? AND deleted_at IS NULL`,
    goalId,
  ) ?? { total: 0, done: 0 };
  db.runSync('UPDATE goals SET target_value = ?, updated_at = ?, dirty = 1 WHERE id = ?', counts.total, now, goalId);
  if (recordEntry) insertEntry({ goal_id: goalId, value: counts.done, note: null, recorded_at: now }, now);
}

export function insertGoal(input: NewGoalInput): { id: string; justCompleted: boolean } {
  const id = randomUUID();
  const now = new Date().toISOString();
  let justCompleted = false;
  db.withTransactionSync(() => {
    db.runSync(
      `INSERT INTO goals (id, name, direction, unit_id, color, icon, start_value, target_value, deadline, frequency, reminder_weekday, reminder_hour, reminder_minute, created_at, updated_at, parent_id, kind, template, weight, dirty)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      id,
      input.name,
      input.direction,
      input.unit_id,
      input.color,
      input.icon,
      input.start_value,
      input.target_value,
      input.deadline,
      input.frequency,
      input.reminder?.weekday ?? null,
      input.reminder?.hour ?? null,
      input.reminder?.minute ?? null,
      now,
      now,
      input.parent_id,
      input.kind,
      input.template,
      1,
    );
    if (input.kind === 'checklist') {
      input.items.forEach((title, i) => insertItemRow(id, title, i, now));
      syncChecklist(id, now, false);
    }
    if (input.initial_value !== null) {
      insertEntry({ goal_id: id, value: input.initial_value, note: null, recorded_at: now }, now);
    }
    // También la meta principal: una sub-meta nueva puede bajarle el progreso.
    justCompleted = syncCompletion(id, now);
  });
  return { id, justCompleted };
}

/** Agrega un ítem al final de la checklist. */
export function insertItem(goalId: string, title: string) {
  const now = new Date().toISOString();
  db.withTransactionSync(() => {
    const last = db.getFirstSync<{ position: number | null }>(
      'SELECT MAX(position) AS position FROM goal_items WHERE goal_id = ? AND deleted_at IS NULL',
      goalId,
    );
    insertItemRow(goalId, title, (last?.position ?? -1) + 1, now);
    syncChecklist(goalId, now, false);
    syncCompletion(goalId, now);
  });
}

/** Marca o desmarca un ítem. Devuelve true si eso cumplió la checklist. */
export function setItemDone(itemId: string, done: boolean): boolean {
  const now = new Date().toISOString();
  let justCompleted = false;
  db.withTransactionSync(() => {
    const item = db.getFirstSync<GoalItem>('SELECT * FROM goal_items WHERE id = ?', itemId);
    if (!item) return;
    db.runSync('UPDATE goal_items SET done_at = ?, updated_at = ?, dirty = 1 WHERE id = ?', done ? now : null, now, itemId);
    syncChecklist(item.goal_id, now, true);
    justCompleted = syncCompletion(item.goal_id, now);
  });
  return justCompleted;
}

export function softDeleteItem(itemId: string) {
  const now = new Date().toISOString();
  db.withTransactionSync(() => {
    const item = db.getFirstSync<GoalItem>('SELECT * FROM goal_items WHERE id = ?', itemId);
    if (!item) return;
    db.runSync('UPDATE goal_items SET deleted_at = ?, updated_at = ?, dirty = 1 WHERE id = ?', now, now, itemId);
    syncChecklist(item.goal_id, now, false);
    syncCompletion(item.goal_id, now);
  });
}

/** Un hito se marca hecho (1) o pendiente (0) con un registro, como cualquier avance. */
export function setMilestoneDone(goalId: string, done: boolean): boolean {
  return insertLogEntry({ goal_id: goalId, value: done ? 1 : 0, note: null, recorded_at: new Date().toISOString() });
}

/** Mueve una meta dentro de otra (o la deja suelta con null). Recalcula ambas metas principales. */
export function setGoalParent(goalId: string, parentId: string | null) {
  const now = new Date().toISOString();
  db.withTransactionSync(() => {
    const previous = db.getFirstSync<{ parent_id: string | null }>('SELECT parent_id FROM goals WHERE id = ?', goalId);
    db.runSync('UPDATE goals SET parent_id = ?, updated_at = ?, dirty = 1 WHERE id = ?', parentId, now, goalId);
    if (previous?.parent_id) syncCompletion(previous.parent_id, now);
    syncCompletion(goalId, now);
  });
}

/** Devuelve true si este registro cumplió la meta. */
export function insertLogEntry(input: NewEntryInput): boolean {
  const now = new Date().toISOString();
  let justCompleted = false;
  db.withTransactionSync(() => {
    insertEntry(input, now);
    db.runSync('UPDATE goals SET updated_at = ?, dirty = 1 WHERE id = ?', now, input.goal_id);
    justCompleted = syncCompletion(input.goal_id, now);
  });
  return justCompleted;
}

/** Devuelve true si la edición cumplió la meta. */
export function updateGoalRow(goalId: string, update: GoalUpdate): boolean {
  const now = new Date().toISOString();
  let justCompleted = false;
  db.withTransactionSync(() => {
    db.runSync(
      `UPDATE goals SET name = ?, direction = ?, unit_id = ?, color = ?, icon = ?, start_value = ?, target_value = ?,
       deadline = ?, frequency = ?, reminder_weekday = ?, reminder_hour = ?, reminder_minute = ?, updated_at = ?, dirty = 1 WHERE id = ?`,
      update.name,
      update.direction,
      update.unit_id,
      update.color,
      update.icon,
      update.start_value,
      update.target_value,
      update.deadline,
      update.frequency,
      update.reminder?.weekday ?? null,
      update.reminder?.hour ?? null,
      update.reminder?.minute ?? null,
      now,
      goalId,
    );
    if (update.new_current !== null) {
      insertEntry({ goal_id: goalId, value: update.new_current, note: null, recorded_at: now }, now);
    }
    justCompleted = syncCompletion(goalId, now, true);
  });
  return justCompleted;
}

export function setGoalArchived(goalId: string, archived: boolean) {
  const now = new Date().toISOString();
  db.withTransactionSync(() => {
    db.runSync('UPDATE goals SET archived_at = ?, updated_at = ?, dirty = 1 WHERE id = ?', archived ? now : null, now, goalId);
    // Una sub-meta archivada deja de contar para su meta principal.
    const parent = db.getFirstSync<{ parent_id: string | null }>('SELECT parent_id FROM goals WHERE id = ?', goalId);
    if (parent?.parent_id) syncCompletion(parent.parent_id, now);
  });
}

/** Ids de la meta y de todas sus sub-metas, a cualquier profundidad. */
function subtreeIds(goalId: string): string[] {
  const ids = [goalId];
  for (let i = 0; i < ids.length && ids.length < 1000; i++) {
    const children = db.getAllSync<{ id: string }>(
      'SELECT id FROM goals WHERE parent_id = ? AND deleted_at IS NULL',
      ids[i],
    );
    for (const child of children) if (!ids.includes(child.id)) ids.push(child.id);
  }
  return ids;
}

/** Soft delete de la meta, sus sub-metas, sus registros y sus ítems. */
export function softDeleteGoal(goalId: string) {
  const now = new Date().toISOString();
  db.withTransactionSync(() => {
    const parent = db.getFirstSync<{ parent_id: string | null }>('SELECT parent_id FROM goals WHERE id = ?', goalId);
    for (const id of subtreeIds(goalId)) {
      db.runSync('UPDATE goals SET deleted_at = ?, updated_at = ?, dirty = 1 WHERE id = ?', now, now, id);
      db.runSync('UPDATE entries SET deleted_at = ?, updated_at = ?, dirty = 1 WHERE goal_id = ? AND deleted_at IS NULL', now, now, id);
      db.runSync('UPDATE goal_items SET deleted_at = ?, updated_at = ?, dirty = 1 WHERE goal_id = ? AND deleted_at IS NULL', now, now, id);
    }
    if (parent?.parent_id) syncCompletion(parent.parent_id, now);
  });
}

// --- Unidades propias -------------------------------------------------------

export type CustomUnitRow = { id: string; name: string };

export function selectCustomUnits(): CustomUnitRow[] {
  return db.getAllSync<CustomUnitRow>(
    'SELECT id, name FROM custom_units WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE',
  );
}

/**
 * Guarda una unidad propia. El id sale del nombre: si ya existía (o estaba borrada) se reutiliza y
 * se actualiza cómo se escribe.
 */
export function upsertCustomUnit(id: string, name: string) {
  const now = new Date().toISOString();
  db.runSync(
    `INSERT INTO custom_units (id, name, created_at, updated_at, dirty) VALUES (?, ?, ?, ?, 1)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, deleted_at = NULL, updated_at = excluded.updated_at, dirty = 1`,
    id,
    name,
    now,
    now,
  );
}

export function getKv(key: string): string | null {
  return db.getFirstSync<{ value: string | null }>('SELECT value FROM kv WHERE key = ?', key)?.value ?? null;
}

export function setKv(key: string, value: string) {
  db.runSync('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

export function deleteKv(key: string) {
  db.runSync('DELETE FROM kv WHERE key = ?', key);
}

export type SyncTable = 'goals' | 'entries';

export type SyncRow = { id: string; updated_at: string } & Record<string, unknown>;

/** Columnas compartidas con brote-api; `dirty` es solo local y `synced_at` solo remoto. */
export const SYNC_COLUMNS: Record<SyncTable, readonly string[]> = {
  goals: [
    'id',
    'name',
    'direction',
    'unit',
    'color',
    'icon',
    'start_value',
    'target_value',
    'deadline',
    'frequency',
    'reminder_weekday',
    'reminder_hour',
    'reminder_minute',
    'completed_at',
    'archived_at',
    'created_at',
    'updated_at',
    'deleted_at',
  ],
  entries: ['id', 'goal_id', 'value', 'note', 'recorded_at', 'created_at', 'updated_at', 'deleted_at'],
};

/** Las metas van primero: los registros dependen de ellas. */
export const SYNC_ORDER: readonly SyncTable[] = ['goals', 'entries'];

const TIMESTAMP_COLUMNS = new Set([
  'deadline',
  'completed_at',
  'archived_at',
  'created_at',
  'updated_at',
  'deleted_at',
  'recorded_at',
]);

/**
 * Deja una fila remota con el formato local: solo las columnas locales, y las fechas como "…Z"
 * (si el servidor mandara "…+00:00", los mismos instantes serían cadenas distintas).
 */
export function normalizeRemoteRow(table: SyncTable, remote: Record<string, unknown>): SyncRow {
  const row: Record<string, unknown> = {};
  for (const column of SYNC_COLUMNS[table]) {
    const value = remote[column] ?? null;
    row[column] = TIMESTAMP_COLUMNS.has(column) && typeof value === 'string' ? new Date(value).toISOString() : value;
  }
  return row as SyncRow;
}

/** Last-write-wins: en un empate se conserva lo local. */
export function shouldApplyRemote(localUpdatedAt: string | undefined, remoteUpdatedAt: string): boolean {
  if (localUpdatedAt === undefined) return true;
  return new Date(remoteUpdatedAt).getTime() > new Date(localUpdatedAt).getTime();
}

/**
 * Campos de brote-api que la app todavía no guarda (metas anidadas). Mientras tanto, toda meta se sube
 * como una meta simple sin meta principal.
 */
const GOAL_DEFAULTS = { parent_id: null, kind: 'numeric', template: null, weight: 1 } as const;

/** Fila local → cuerpo que espera brote-api: solo las columnas compartidas, más los campos que faltan. */
export function toRemoteRow(table: SyncTable, row: SyncRow): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const column of SYNC_COLUMNS[table]) out[column] = row[column] ?? null;
  return table === 'goals' ? { ...GOAL_DEFAULTS, ...out } : out;
}

/** Filas que cambiaron desde el cursor y el cursor nuevo que dio el servidor (null si no hubo filas). */
export type RemotePull = { rows: Record<string, unknown>[]; cursor: string | null };

export type SyncPorts = {
  getCursor(table: SyncTable): string | null;
  setCursor(table: SyncTable, cursor: string): void;
  fetchRemote(table: SyncTable, cursor: string | null): Promise<RemotePull>;
  getLocalUpdatedAt(table: SyncTable, ids: string[]): Map<string, string>;
  applyRemote(table: SyncTable, rows: SyncRow[]): void;
  readDirty(table: SyncTable): SyncRow[];
  upsertRemote(table: SyncTable, rows: SyncRow[]): Promise<void>;
  /** Limpia `dirty` solo si la fila no cambió desde que se leyó. */
  markClean(table: SyncTable, rows: SyncRow[]): void;
};

export type SyncResult = { pulled: number; pushed: number };

/**
 * Trae antes de subir: así una fila local vieja nunca pisa una más nueva de la nube,
 * porque el pull ya la reemplazó y dejó de estar pendiente.
 */
export async function runSync(ports: SyncPorts): Promise<SyncResult> {
  let pulled = 0;
  for (const table of SYNC_ORDER) {
    const remote = await ports.fetchRemote(table, ports.getCursor(table));
    const rows = remote.rows.map((row) => normalizeRemoteRow(table, row));
    if (rows.length > 0) {
      const local = ports.getLocalUpdatedAt(table, rows.map((row) => row.id));
      const newer = rows.filter((row) => shouldApplyRemote(local.get(row.id), row.updated_at));
      if (newer.length > 0) ports.applyRemote(table, newer);
      pulled += newer.length;
    }
    // El cursor es la hora del servidor (synced_at), no la del celular: así no se pierde una edición
    // hecha sin conexión que sube tarde con un updated_at viejo.
    if (remote.cursor) ports.setCursor(table, remote.cursor);
  }

  let pushed = 0;
  for (const table of SYNC_ORDER) {
    const dirty = ports.readDirty(table);
    if (dirty.length === 0) continue;
    await ports.upsertRemote(table, dirty);
    ports.markClean(table, dirty);
    pushed += dirty.length;
  }

  return { pulled, pushed };
}

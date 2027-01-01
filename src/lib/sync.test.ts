import { describe, expect, it } from 'vitest';

import {
  createDevPurchases,
  createUnavailablePurchases,
  isPlusActive,
  isTrialActive,
  isValidEmail,
  latestPlusUntil,
  lifetimePrice,
  LIFETIME_UNTIL,
  PurchasesUnavailableError,
  trialDaysLeft,
  trialEndsAt,
  untilFromEntitlement,
} from './purchases';
import {
  normalizeRemoteRow,
  runSync,
  shouldApplyRemote,
  toRemoteRow,
  type SyncPorts,
  type SyncRow,
  type SyncTable,
} from './sync';

type Row = SyncRow & { dirty?: boolean; name?: string; synced_at?: string };

/** Simula sqlite y brote-api en memoria. El servidor marca cada escritura con su propio reloj. */
function makeWorld() {
  let clock = 0;
  const serverNow = () => new Date(Date.UTC(2027, 0, 1) + ++clock * 1000).toISOString();
  const local: Record<SyncTable, Map<string, Row>> = { custom_units: new Map(), goals: new Map(), entries: new Map(), goal_items: new Map() };
  const remote: Record<SyncTable, Map<string, Row>> = { custom_units: new Map(), goals: new Map(), entries: new Map(), goal_items: new Map() };
  const cursors: Partial<Record<SyncTable, string>> = {};
  const calls: string[] = [];
  let failUpsert = false;

  const ports: SyncPorts = {
    getCursor: (t) => cursors[t] ?? null,
    setCursor: (t, c) => {
      cursors[t] = c;
    },
    fetchRemote: async (t, since) => {
      calls.push(`pull:${t}`);
      const rows = [...remote[t].values()].filter((r) => !since || r.synced_at! > since);
      const cursor = rows.reduce<string | null>((max, r) => (max && max > r.synced_at! ? max : r.synced_at!), null);
      return { rows, cursor };
    },
    getLocalUpdatedAt: (t, ids) =>
      new Map(ids.filter((id) => local[t].has(id)).map((id) => [id, local[t].get(id)!.updated_at])),
    applyRemote: (t, rows) => rows.forEach((r) => local[t].set(r.id, { ...r, dirty: false })),
    readDirty: (t) => [...local[t].values()].filter((r) => r.dirty),
    upsertRemote: async (t, rows) => {
      calls.push(`push:${t}`);
      if (failUpsert) throw new Error('offline');
      rows.forEach((r) => remote[t].set(r.id, { ...r, dirty: undefined, synced_at: serverNow() }));
    },
    markClean: (t, rows) =>
      rows.forEach((r) => {
        const row = local[t].get(r.id);
        if (row && row.updated_at === r.updated_at) row.dirty = false;
      }),
  };
  /** Otra copia escribe en la nube. */
  const writeRemote = (t: SyncTable, row: Row) => remote[t].set(row.id, { ...row, synced_at: serverNow() });
  return { local, remote, cursors, calls, ports, writeRemote, setFail: (v: boolean) => (failUpsert = v) };
}

const T1 = '2026-11-01T10:00:00.000Z';
const T2 = '2026-11-02T10:00:00.000Z';

describe('shouldApplyRemote', () => {
  it('aplica filas nuevas o más recientes', () => {
    expect(shouldApplyRemote(undefined, T1)).toBe(true);
    expect(shouldApplyRemote(T1, T2)).toBe(true);
  });
  it('conserva lo local si es más reciente o empatan', () => {
    expect(shouldApplyRemote(T2, T1)).toBe(false);
    expect(shouldApplyRemote(T1, T1)).toBe(false);
  });
  it('compara instantes aunque cambie el formato', () => {
    expect(shouldApplyRemote('2026-11-01T10:00:00.000Z', '2026-11-01T10:00:00+00:00')).toBe(false);
  });
});

describe('normalizeRemoteRow', () => {
  it('convierte fechas, descarta user_id y rellena nulos', () => {
    const row = normalizeRemoteRow('entries', {
      id: 'e',
      goal_id: 'g',
      value: 5,
      recorded_at: '2026-11-01T10:00:00+00:00',
      created_at: '2026-11-01T10:00:00+00:00',
      updated_at: '2026-11-01T10:00:00+00:00',
      user_id: 'u',
    });
    expect(row.updated_at).toBe('2026-11-01T10:00:00.000Z');
    expect(row).not.toHaveProperty('user_id');
    expect(row.note).toBeNull();
    expect(row.deleted_at).toBeNull();
  });
});

describe('unidades al traer metas', () => {
  it('una meta sin unit_id se convierte desde el texto viejo', () => {
    expect(normalizeRemoteRow('goals', { id: 'g', updated_at: T1, unit_id: null, unit: 'Páginas' }).unit_id).toBe('pages');
    expect(normalizeRemoteRow('goals', { id: 'g', updated_at: T1, unit: 'repeticiones' }).unit_id).toBe(
      '55568096-03b8-56fc-88db-ae9e9f65ce65',
    );
    expect(normalizeRemoteRow('goals', { id: 'g', updated_at: T1, unit_id: 'kg', unit: 'km' }).unit_id).toBe('kg');
  });
});

describe('toRemoteRow', () => {
  it('sube los campos de metas anidadas', () => {
    const row = toRemoteRow('goals', {
      id: 'g',
      updated_at: T1,
      name: 'Curso',
      parent_id: 'p',
      kind: 'checklist',
      template: 'course',
      weight: 2,
    } as SyncRow);
    expect(row).toMatchObject({ id: 'g', parent_id: 'p', kind: 'checklist', template: 'course', weight: 2 });
    expect(row.deleted_at).toBeNull();
  });
  it('sube la unidad por id, no como texto', () => {
    const row = toRemoteRow('goals', { id: 'g', updated_at: T1, unit_id: 'kg', unit: 'kg' } as SyncRow);
    expect(row.unit_id).toBe('kg');
    expect(row).not.toHaveProperty('unit');
  });
  it('las unidades propias suben solo su nombre', () => {
    const row = toRemoteRow('custom_units', { id: 'u', updated_at: T1, name: 'reps', dirty: 1 } as SyncRow);
    expect(Object.keys(row).sort()).toEqual(['created_at', 'deleted_at', 'id', 'name', 'updated_at']);
  });
  it('no sube columnas que solo existen en el celular', () => {
    const row = toRemoteRow('goals', { id: 'g', updated_at: T1, dirty: 1 } as SyncRow);
    expect(row).not.toHaveProperty('dirty');
  });
  it('los registros no llevan campos de metas', () => {
    const row = toRemoteRow('entries', { id: 'e', updated_at: T1, dirty: 1 } as SyncRow);
    expect(row).not.toHaveProperty('kind');
    expect(row).not.toHaveProperty('dirty');
  });
});

describe('runSync', () => {
  it('trae antes de subir y metas antes que registros', async () => {
    const w = makeWorld();
    w.local.goals.set('g', { id: 'g', updated_at: T1, dirty: true });
    w.local.entries.set('e', { id: 'e', updated_at: T1, dirty: true });
    await runSync(w.ports);
    expect(w.calls).toEqual(['pull:custom_units', 'pull:goals', 'pull:entries', 'pull:goal_items', 'push:goals', 'push:entries']);
  });

  it('sube lo pendiente y lo marca limpio', async () => {
    const w = makeWorld();
    w.local.goals.set('g', { id: 'g', updated_at: T1, dirty: true });
    expect(await runSync(w.ports)).toEqual({ pulled: 0, pushed: 1 });
    expect(w.remote.goals.has('g')).toBe(true);
    expect(w.local.goals.get('g')!.dirty).toBe(false);
  });

  it('una fila local vieja no pisa una más nueva de la nube', async () => {
    const w = makeWorld();
    w.local.goals.set('g', { id: 'g', updated_at: T1, name: 'vieja', dirty: true });
    w.writeRemote('goals', { id: 'g', updated_at: T2, name: 'nueva' });
    await runSync(w.ports);
    expect(w.remote.goals.get('g')!.name).toBe('nueva');
    expect(w.local.goals.get('g')!.dirty).toBe(false);
  });

  it('una fila local más nueva gana y se sube', async () => {
    const w = makeWorld();
    w.local.goals.set('g', { id: 'g', updated_at: T2, name: 'local', dirty: true });
    w.writeRemote('goals', { id: 'g', updated_at: T1, name: 'nube' });
    await runSync(w.ports);
    expect(w.remote.goals.get('g')!.name).toBe('local');
  });

  it('guarda como cursor la hora del servidor, no la del celular', async () => {
    const w = makeWorld();
    w.writeRemote('goals', { id: 'a', updated_at: T2 });
    w.writeRemote('goals', { id: 'b', updated_at: T1 });
    await runSync(w.ports);
    expect(w.cursors.goals).toBe(w.remote.goals.get('b')!.synced_at);
  });

  it('trae una edición sin conexión que subió tarde con un updated_at viejo', async () => {
    const w = makeWorld();
    w.writeRemote('goals', { id: 'a', updated_at: T2 });
    await runSync(w.ports);
    w.writeRemote('goals', { id: 'b', updated_at: T1, name: 'tarde' });
    expect(await runSync(w.ports)).toEqual({ pulled: 1, pushed: 0 });
    expect(w.local.goals.get('b')!.name).toBe('tarde');
  });

  it('sin filas nuevas no mueve el cursor', async () => {
    const w = makeWorld();
    w.writeRemote('goals', { id: 'a', updated_at: T1 });
    await runSync(w.ports);
    const cursor = w.cursors.goals;
    await runSync(w.ports);
    expect(w.cursors.goals).toBe(cursor);
  });

  it('no vuelve a aplicar lo que ya subió', async () => {
    const w = makeWorld();
    w.local.goals.set('g', { id: 'g', updated_at: T1, dirty: true });
    await runSync(w.ports);
    expect(await runSync(w.ports)).toEqual({ pulled: 0, pushed: 0 });
  });

  it('si falla la subida, lo pendiente sigue pendiente', async () => {
    const w = makeWorld();
    w.local.goals.set('g', { id: 'g', updated_at: T1, dirty: true });
    w.setFail(true);
    await expect(runSync(w.ports)).rejects.toThrow('offline');
    expect(w.local.goals.get('g')!.dirty).toBe(true);
  });
});

describe('purchases', () => {
  const now = () => new Date('2026-11-08T12:00:00Z');

  it('el stub concede Pro de por vida y lo restaura', async () => {
    let saved: string | null = null;
    const p = createDevPurchases({ get: () => saved, set: (v) => (saved = v) });
    expect(await p.restore()).toBeNull();
    expect(await p.purchase('lifetime')).toBe(LIFETIME_UNTIL);
    expect(await p.restore()).toBe(LIFETIME_UNTIL);
    expect(isPlusActive(LIFETIME_UNTIL, new Date('2090-01-01'))).toBe(true);
  });
  it('producción sin RevenueCat no concede Pro', async () => {
    await expect(createUnavailablePurchases().purchase('lifetime')).rejects.toBeInstanceOf(PurchasesUnavailableError);
  });
  it('la prueba dura 7 días desde el primer uso', () => {
    const start = '2026-11-08T12:00:00.000Z';
    expect(trialEndsAt(start).toISOString()).toBe('2026-11-15T12:00:00.000Z');
    expect(isTrialActive(start, new Date('2026-11-15T11:59:00Z'))).toBe(true);
    expect(isTrialActive(start, new Date('2026-11-15T12:00:00Z'))).toBe(false);
    expect(trialDaysLeft(start, now())).toBe(7);
    expect(trialDaysLeft(start, new Date('2026-11-15T10:00:00Z'))).toBe(1);
    expect(trialDaysLeft(start, new Date('2026-11-20T00:00:00Z'))).toBe(0);
  });
  it('lee el entitlement de RevenueCat', () => {
    expect(untilFromEntitlement(undefined)).toBeNull();
    expect(untilFromEntitlement({ expirationDate: null })).toBe(LIFETIME_UNTIL);
    expect(untilFromEntitlement({ expirationDate: '2027-01-01T00:00:00Z' })).toBe('2027-01-01T00:00:00Z');
  });
  it('precio en soles para Perú y en dólares para el resto', () => {
    expect(lifetimePrice('PEN')).toBe('S/ 49.90');
    expect(lifetimePrice('USD')).toBe('US$12.99');
    expect(lifetimePrice(null)).toBe('US$12.99');
  });
  it('Plus depende de la fecha de vencimiento', () => {
    expect(isPlusActive(null, now())).toBe(false);
    expect(isPlusActive('2026-11-09T00:00:00Z', now())).toBe(true);
    expect(isPlusActive('2026-11-01T00:00:00Z', now())).toBe(false);
  });
  it('elige el vencimiento más lejano', () => {
    expect(latestPlusUntil(null, T1, T2)).toBe(T2);
    expect(latestPlusUntil(null, null)).toBeNull();
  });
  it('valida correos', () => {
    expect(isValidEmail(' ana@orbe.pe ')).toBe(true);
    expect(isValidEmail('ana@orbe')).toBe(false);
  });
});

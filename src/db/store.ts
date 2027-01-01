import { useMemo, useSyncExternalStore } from 'react';

import { subscribeLang } from '@/i18n';
import type { NewGoalInput } from '@/lib/goalDraft';
import type { GoalUpdate } from '@/lib/goalEdit';
import { measureGoals } from '@/lib/nesting';
import { resolveUnitText } from '@/lib/units';

import {
  getKv,
  insertGoal,
  insertItem,
  insertLogEntry,
  selectEntries,
  selectGoals,
  selectItems,
  setGoalArchived,
  setGoalParent,
  setItemDone,
  setKv,
  setMilestoneDone,
  softDeleteGoal,
  softDeleteItem,
  updateGoalRow,
  upsertCustomUnit,
  type Entry,
  type Goal,
  type GoalItem,
  type NewEntryInput,
} from './repo';
import { getRawUnitCatalog, reloadCustomUnits, subscribeUnitCatalog, unitResolver } from './units';

export type GoalView = Goal & {
  /** Cómo se escribe la unidad en el idioma de la app ("kg", "páginas", "S/" o el nombre de una propia). */
  unit: string;
  /** Paso de los botones − / + al registrar. */
  unitStep: number;
  current: number;
  progress: number;
  entries: Entry[];
  /** Ítems de una checklist; vacío en los demás tipos. */
  items: GoalItem[];
};

type Snapshot = { goals: GoalView[] };

function groupByGoal<T extends { goal_id: string }>(rows: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.goal_id);
    if (list) list.push(row);
    else map.set(row.goal_id, [row]);
  }
  return map;
}

function load(): Snapshot {
  const goals = selectGoals();
  const entriesByGoal = groupByGoal(selectEntries());
  const itemsByGoal = groupByGoal(selectItems());
  const measures = measureGoals(goals, entriesByGoal, itemsByGoal);
  const unitOf = unitResolver();
  return {
    goals: goals.map((goal) => {
      const unit = unitOf(goal.unit_id);
      const measure = measures.get(goal.id) ?? { current: goal.start_value, target: goal.target_value, progress: 0 };
      return {
        ...goal,
        unit: unit.label,
        unitStep: unit.step,
        // En una checklist el objetivo sigue a la cantidad de ítems aunque el sync aún no lo haya traído.
        target_value: measure.target,
        entries: entriesByGoal.get(goal.id) ?? [],
        items: itemsByGoal.get(goal.id) ?? [],
        current: measure.current,
        progress: measure.progress,
      };
    }),
  };
}

let snapshot = load();
const listeners = new Set<() => void>();

/** Relee sqlite; lo usa también el sync tras traer cambios remotos. */
export function reloadGoals() {
  snapshot = load();
  listeners.forEach((listener) => listener());
}

// La etiqueta de la unidad depende del idioma y del catálogo.
subscribeLang(reloadGoals);
subscribeUnitCatalog(reloadGoals);

let afterWrite: (() => void) | null = null;

/** Registra el aviso de que hubo una escritura local (dispara el sync con debounce). */
export function setAfterWrite(callback: (() => void) | null) {
  afterWrite = callback;
}

function refresh() {
  reloadGoals();
  afterWrite?.();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = () => snapshot;

export const subscribeGoals = subscribe;

/** Metas activas (no archivadas). */
export function useGoals(): GoalView[] {
  const goals = useSyncExternalStore(subscribe, getSnapshot).goals;
  return useMemo(() => goals.filter((goal) => !goal.archived_at), [goals]);
}

export function useArchivedGoals(): GoalView[] {
  const goals = useSyncExternalStore(subscribe, getSnapshot).goals;
  return useMemo(() => goals.filter((goal) => goal.archived_at), [goals]);
}

/** Metas activas que no cuelgan de otra: las que muestra Inicio. */
export function useTopGoals(): GoalView[] {
  const goals = useGoals();
  return useMemo(() => goals.filter((goal) => !goal.parent_id), [goals]);
}

/** Sub-metas activas de una meta principal. */
export function useChildGoals(parentId: string): GoalView[] {
  const goals = useGoals();
  return useMemo(() => goals.filter((goal) => goal.parent_id === parentId), [goals, parentId]);
}

export function useGoal(id: string): GoalView | undefined {
  return useGoals().find((goal) => goal.id === id);
}

/** Todas las metas vigentes, para exportar. */
export const getAllGoals = () => snapshot.goals;

/** Meta recién cumplida, en espera de que Detalle muestre la celebración. Solo se entrega una vez. */
let pendingCelebration: string | null = null;

function flagCelebration(goalId: string, justCompleted: boolean) {
  if (justCompleted) pendingCelebration = goalId;
}

export function consumeCelebration(goalId: string): boolean {
  if (pendingCelebration !== goalId) return false;
  pendingCelebration = null;
  return true;
}

export function createGoal(input: NewGoalInput): string {
  const { id, justCompleted } = insertGoal(input);
  flagCelebration(id, justCompleted);
  refresh();
  return id;
}

export function logEntry(input: NewEntryInput) {
  flagCelebration(input.goal_id, insertLogEntry(input));
  refresh();
}

export function updateGoal(goalId: string, update: GoalUpdate) {
  flagCelebration(goalId, updateGoalRow(goalId, update));
  refresh();
}

export function archiveGoal(goalId: string, archived: boolean) {
  setGoalArchived(goalId, archived);
  refresh();
}

export function deleteGoal(goalId: string) {
  softDeleteGoal(goalId);
  refresh();
}

export function addItem(goalId: string, title: string) {
  insertItem(goalId, title);
  refresh();
}

export function toggleItem(goalId: string, itemId: string, done: boolean) {
  flagCelebration(goalId, setItemDone(itemId, done));
  refresh();
}

export function deleteItem(itemId: string) {
  softDeleteItem(itemId);
  refresh();
}

export function setMilestone(goalId: string, done: boolean) {
  flagCelebration(goalId, setMilestoneDone(goalId, done));
  refresh();
}

/** Mueve una meta dentro de una meta principal, o la deja suelta con null. */
export function moveGoal(goalId: string, parentId: string | null) {
  setGoalParent(goalId, parentId);
  refresh();
}

/**
 * Crea (o reutiliza) una unidad propia y devuelve su id. Si el nombre ya es una unidad del catálogo
 * ("kg", "horas"), devuelve esa en vez de duplicarla.
 */
export function createCustomUnit(name: string): string {
  const resolved = resolveUnitText(name, getRawUnitCatalog());
  if (resolved.kind === 'general') return resolved.id;
  upsertCustomUnit(resolved.id, resolved.name);
  reloadCustomUnits();
  afterWrite?.();
  return resolved.id;
}

const ONBOARDED_KEY = 'onboarded';

export const isOnboarded = () => getKv(ONBOARDED_KEY) === '1';

export function markOnboarded() {
  setKv(ONBOARDED_KEY, '1');
}

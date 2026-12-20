import { computeProgress, currentValue, type EntryPoint } from './progress';

/**
 * Cómo se mide una meta. Todas se reducen a la misma regla:
 * progreso = (actual − inicial) / (objetivo − inicial), entre 0 y 1.
 */
export type GoalKind = 'numeric' | 'checklist' | 'milestone' | 'composite';

/** Plantilla de origen: solo cambia los valores con que se crea la meta, no su formato. */
export type GoalTemplate = 'course' | 'book' | 'exam' | null;

export type ProgressGoal = {
  id: string;
  parent_id: string | null;
  kind: GoalKind;
  weight: number;
  start_value: number;
  target_value: number;
  archived_at: string | null;
};

export type ProgressItem = { goal_id: string; done_at: string | null };

export type GoalMeasure = {
  /** Valor actual en la unidad de la meta (en una meta principal, el porcentaje 0–100). */
  current: number;
  /** Objetivo vigente (en una checklist, la cantidad de ítems). */
  target: number;
  progress: number;
};

/** Tope de niveles al recorrer metas anidadas: protege de un ciclo en datos corruptos. */
const MAX_DEPTH = 8;

/** Promedio ponderado del progreso de las sub-metas activas; sin sub-metas, 0. */
export function weightedProgress(children: readonly { progress: number; weight: number }[]): number {
  const total = children.reduce((sum, child) => sum + Math.max(child.weight, 0), 0);
  if (total <= 0) return 0;
  return children.reduce((sum, child) => sum + child.progress * Math.max(child.weight, 0), 0) / total;
}

/**
 * Progreso de todas las metas. Los registros y los ítems llegan agrupados por meta; las sub-metas
 * archivadas no cuentan para su meta principal.
 */
export function measureGoals(
  goals: readonly ProgressGoal[],
  entriesByGoal: ReadonlyMap<string, readonly EntryPoint[]>,
  itemsByGoal: ReadonlyMap<string, readonly ProgressItem[]>,
): Map<string, GoalMeasure> {
  const childrenOf = new Map<string, ProgressGoal[]>();
  for (const goal of goals) {
    if (!goal.parent_id || goal.archived_at) continue;
    const list = childrenOf.get(goal.parent_id);
    if (list) list.push(goal);
    else childrenOf.set(goal.parent_id, [goal]);
  }

  const result = new Map<string, GoalMeasure>();
  const measure = (goal: ProgressGoal, depth: number): GoalMeasure => {
    const cached = result.get(goal.id);
    if (cached) return cached;

    let value: GoalMeasure;
    if (goal.kind === 'composite') {
      const children = depth < MAX_DEPTH ? (childrenOf.get(goal.id) ?? []) : [];
      const progress = weightedProgress(
        children.map((child) => ({ progress: measure(child, depth + 1).progress, weight: child.weight })),
      );
      value = { current: progress * 100, target: 100, progress };
    } else if (goal.kind === 'checklist') {
      const items = itemsByGoal.get(goal.id) ?? [];
      const done = items.filter((item) => item.done_at).length;
      value = { current: done, target: items.length, progress: items.length === 0 ? 0 : done / items.length };
    } else {
      const current = currentValue(goal.start_value, entriesByGoal.get(goal.id) ?? []);
      value = { current, target: goal.target_value, progress: computeProgress(goal.start_value, goal.target_value, current) };
    }
    result.set(goal.id, value);
    return value;
  };

  for (const goal of goals) measure(goal, 0);
  return result;
}

/** Cadena de metas principales hacia arriba, desde la meta principal directa. */
export function ancestorsOf(goalId: string, parentOf: (id: string) => string | null): string[] {
  const chain: string[] = [];
  let parent = parentOf(goalId);
  while (parent && !chain.includes(parent) && chain.length < MAX_DEPTH) {
    chain.push(parent);
    parent = parentOf(parent);
  }
  return chain;
}

/** Si `goalId` puede colgar de `parentId` sin formar un ciclo. */
export function canNest(goalId: string, parentId: string, parentOf: (id: string) => string | null): boolean {
  if (goalId === parentId) return false;
  return !ancestorsOf(parentId, parentOf).includes(goalId);
}

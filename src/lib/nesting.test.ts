import { describe, expect, it } from 'vitest';

import { ancestorsOf, canNest, measureGoals, weightedProgress, type ProgressGoal, type ProgressItem } from './nesting';
import type { EntryPoint } from './progress';

const T = '2026-12-01T10:00:00.000Z';

function goal(partial: Partial<ProgressGoal> & { id: string }): ProgressGoal {
  return {
    parent_id: null,
    kind: 'numeric',
    weight: 1,
    start_value: 0,
    target_value: 100,
    archived_at: null,
    ...partial,
  };
}

const entry = (value: number): EntryPoint => ({ value, recorded_at: T, created_at: T });

describe('weightedProgress', () => {
  it('promedia con pesos y sin sub-metas da 0', () => {
    expect(weightedProgress([])).toBe(0);
    expect(weightedProgress([{ progress: 1, weight: 1 }, { progress: 0, weight: 1 }])).toBe(0.5);
    expect(weightedProgress([{ progress: 1, weight: 3 }, { progress: 0, weight: 1 }])).toBe(0.75);
  });
});

describe('measureGoals', () => {
  it('certificación AWS: curso (checklist), libro (páginas) y examen (hito)', () => {
    const goals = [
      goal({ id: 'aws', kind: 'composite' }),
      goal({ id: 'curso', parent_id: 'aws', kind: 'checklist', target_value: 8 }),
      goal({ id: 'libro', parent_id: 'aws', target_value: 300 }),
      goal({ id: 'examen', parent_id: 'aws', kind: 'milestone', target_value: 1 }),
    ];
    const items: ProgressItem[] = [
      ...Array.from({ length: 3 }, () => ({ goal_id: 'curso', done_at: T })),
      ...Array.from({ length: 5 }, () => ({ goal_id: 'curso', done_at: null })),
    ];
    const m = measureGoals(goals, new Map([['libro', [entry(120)]]]), new Map([['curso', items]]));

    expect(m.get('curso')).toEqual({ current: 3, target: 8, progress: 0.375 });
    expect(m.get('libro')!.progress).toBe(0.4);
    expect(m.get('examen')!.progress).toBe(0);
    expect(m.get('aws')!.progress).toBeCloseTo((0.375 + 0.4 + 0) / 3);
    expect(m.get('aws')!.current).toBeCloseTo(25.83, 1);
  });

  it('un hito hecho vale 1', () => {
    const m = measureGoals([goal({ id: 'e', kind: 'milestone', target_value: 1 })], new Map([['e', [entry(1)]]]), new Map());
    expect(m.get('e')!.progress).toBe(1);
  });

  it('una checklist vacía está en 0', () => {
    expect(measureGoals([goal({ id: 'c', kind: 'checklist' })], new Map(), new Map()).get('c')!.progress).toBe(0);
  });

  it('las sub-metas archivadas no cuentan', () => {
    const goals = [
      goal({ id: 'p', kind: 'composite' }),
      goal({ id: 'a', parent_id: 'p', kind: 'milestone', target_value: 1 }),
      goal({ id: 'b', parent_id: 'p', kind: 'milestone', target_value: 1, archived_at: T }),
    ];
    const m = measureGoals(goals, new Map([['a', [entry(1)]]]), new Map());
    expect(m.get('p')!.progress).toBe(1);
  });

  it('metas principales dentro de otras y un ciclo corrupto no se cuelgan', () => {
    const goals = [
      goal({ id: 'raiz', kind: 'composite' }),
      goal({ id: 'medio', parent_id: 'raiz', kind: 'composite' }),
      goal({ id: 'hoja', parent_id: 'medio', kind: 'milestone', target_value: 1 }),
      goal({ id: 'x', parent_id: 'y', kind: 'composite' }),
      goal({ id: 'y', parent_id: 'x', kind: 'composite' }),
    ];
    const m = measureGoals(goals, new Map([['hoja', [entry(1)]]]), new Map());
    expect(m.get('raiz')!.progress).toBe(1);
    expect(m.get('x')!.progress).toBe(0);
  });
});

describe('ancestros y ciclos', () => {
  const parents: Record<string, string | null> = { a: null, b: 'a', c: 'b' };
  const parentOf = (id: string) => parents[id] ?? null;

  it('sube por la cadena', () => {
    expect(ancestorsOf('c', parentOf)).toEqual(['b', 'a']);
  });

  it('no deja meter una meta dentro de sí misma ni de sus descendientes', () => {
    expect(canNest('a', 'a', parentOf)).toBe(false);
    expect(canNest('a', 'c', parentOf)).toBe(false);
    expect(canNest('c', 'a', parentOf)).toBe(true);
  });
});

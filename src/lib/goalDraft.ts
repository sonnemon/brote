import { strings } from '../i18n';

import { parseDecimal, parseStart } from './format';
import type { GoalKind, GoalTemplate } from './nesting';
import { isValidRange, presetValue, type Direction, type Frequency } from './progress';
import type { ReminderConfig } from './reminders';

export type GoalDraft = {
  name: string;
  direction: Direction;
  /** Unidad elegida: id del catálogo o UUID de una propia; '' si aún no hay. */
  unitId: string;
  color: string;
  /** Clave del icono (ver goalIcons). */
  icon: string;
  /** true mientras el icono siga la sugerencia del nombre; false cuando el usuario lo eligió. */
  iconAuto: boolean;
  startText: string;
  targetText: string;
  hasProgress: boolean;
  /** Atajo elegido (0, 0.25, 0.5, 0.75); null si el valor actual es libre. */
  presetFraction: number | null;
  currentText: string;
  hasDeadline: boolean;
  deadline: Date;
  frequency: Frequency;
  reminder: ReminderConfig | null;
  kind: GoalKind;
  template: GoalTemplate;
  /** Meta principal donde se crea; null si es una meta suelta. */
  parentId: string | null;
  /** Ítems de una checklist, uno por línea. */
  itemsText: string;
};

export type NewGoalInput = {
  name: string;
  direction: Direction;
  unit_id: string;
  color: string;
  icon: string;
  start_value: number;
  target_value: number;
  deadline: string | null;
  frequency: Frequency;
  reminder: ReminderConfig | null;
  /** Valor del primer registro cuando el usuario ya tiene avance. */
  initial_value: number | null;
  parent_id: string | null;
  kind: GoalKind;
  template: GoalTemplate;
  /** Ítems iniciales de una checklist. */
  items: string[];
};

/** Plantillas para crear una meta: todas producen el mismo formato que una meta creada desde cero. */
export type GoalPreset =
  | 'scratch'
  | 'book'
  | 'coursePercent'
  | 'courseTopics'
  | 'exam'
  | 'requirement'
  | 'checklist'
  | 'composite';

export const GOAL_PRESETS: readonly GoalPreset[] = [
  'scratch',
  'book',
  'coursePercent',
  'courseTopics',
  'exam',
  'requirement',
  'checklist',
  'composite',
];

/** Cambios que una plantilla aplica al borrador. */
export function presetPatch(preset: GoalPreset): Partial<GoalDraft> {
  switch (preset) {
    case 'scratch':
      return { kind: 'numeric', template: null, direction: 'up', unitId: 'kg', startText: '0', targetText: '', iconAuto: true };
    case 'book':
      return { kind: 'numeric', template: 'book', direction: 'up', unitId: 'pages', startText: '0', icon: 'library', iconAuto: false };
    case 'coursePercent':
      return { kind: 'numeric', template: 'course', direction: 'up', unitId: 'percent', startText: '0', targetText: '100', icon: 'lightbulb', iconAuto: false };
    case 'courseTopics':
      return { kind: 'checklist', template: 'course', unitId: 'topics', icon: 'lightbulb', iconAuto: false };
    case 'exam':
      return { kind: 'milestone', template: 'exam', unitId: 'milestone', icon: 'medal', iconAuto: false };
    case 'requirement':
      return { kind: 'milestone', template: null, unitId: 'milestone' };
    case 'checklist':
      return { kind: 'checklist', template: null, unitId: 'items' };
    case 'composite':
      return { kind: 'composite', template: null, unitId: 'percent', icon: 'trophy', iconAuto: false, frequency: 'free', reminder: null };
  }
}

/** Ítems de la checklist: una línea por ítem, sin vacíos. */
export function draftItems(draft: GoalDraft): string[] {
  return draft.itemsText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * Validación de las metas que no son numéricas. Una checklist puede crearse vacía: sus ítems se agregan adentro,
 * en su editor, y hasta entonces va en 0%.
 */
export function validateSimple(draft: GoalDraft): string | null {
  if (draft.name.trim() === '') return strings().validation.name;
  return null;
}

/** Todo lo que pide la pantalla Configurar, según cómo se mide la meta. */
export function validateDraft(draft: GoalDraft): string | null {
  if (draft.kind !== 'numeric') return validateSimple(draft);
  return validateWhat(draft) ?? validateFrom(draft);
}

/** Cambiar cómo se mide la meta en Configurar: conserva el nombre, el icono y lo opcional. */
export function kindPatch(kind: GoalKind, draft: GoalDraft): Partial<GoalDraft> {
  switch (kind) {
    case 'numeric':
      return {
        kind,
        template: null,
        unitId: draft.kind === 'numeric' ? draft.unitId : '',
        frequency: draft.frequency === 'free' && draft.kind === 'composite' ? 'weekly' : draft.frequency,
      };
    case 'checklist':
      return { kind, template: null, unitId: 'items' };
    case 'milestone':
      return { kind, template: null, unitId: 'milestone' };
    case 'composite':
      return { kind, template: null, unitId: 'percent', frequency: 'free', reminder: null };
  }
}

export function validateWhat(draft: GoalDraft): string | null {
  if (draft.name.trim() === '') return strings().validation.name;
  if (draft.unitId === '') return strings().validation.unit;
  return null;
}

/** Valor actual efectivo del borrador: atajo, valor libre o el inicial. */
export function draftCurrent(draft: GoalDraft): number {
  const start = parseStart(draft.startText);
  if (!draft.hasProgress) return start;
  if (draft.presetFraction !== null) {
    return presetValue(start, parseDecimal(draft.targetText), draft.presetFraction);
  }
  return parseDecimal(draft.currentText);
}

export function validateFrom(draft: GoalDraft): string | null {
  const start = parseStart(draft.startText);
  const target = parseDecimal(draft.targetText);
  if (!Number.isFinite(start) || !Number.isFinite(target)) return strings().validation.values;
  if (!isValidRange(draft.direction, start, target)) {
    return draft.direction === 'down'
      ? strings().validation.downRange
      : strings().validation.upRange;
  }
  const current = draftCurrent(draft);
  if (!Number.isFinite(current)) return strings().validation.current;
  if (current < Math.min(start, target) || current > Math.max(start, target)) {
    return strings().validation.currentRange;
  }
  return null;
}

/** La unidad que lleva cada tipo que no es numérico si el borrador no trae una. */
function defaultUnitFor(kind: GoalKind): string {
  return kind === 'checklist' ? 'items' : kind === 'milestone' ? 'milestone' : 'percent';
}

export function draftToInput(draft: GoalDraft): NewGoalInput {
  const nesting = { parent_id: draft.parentId, kind: draft.kind, template: draft.template };
  if (draft.kind !== 'numeric') {
    const items = draft.kind === 'checklist' ? draftItems(draft) : [];
    return {
      ...nesting,
      name: draft.name.trim(),
      direction: 'up',
      unit_id: draft.unitId || defaultUnitFor(draft.kind),
      color: draft.color,
      icon: draft.icon,
      start_value: 0,
      target_value: draft.kind === 'milestone' ? 1 : draft.kind === 'composite' ? 100 : items.length,
      deadline: draft.hasDeadline ? draft.deadline.toISOString() : null,
      frequency: draft.frequency,
      reminder: draft.kind === 'composite' ? null : draft.reminder,
      initial_value: null,
      items,
    };
  }
  const start = parseStart(draft.startText);
  const current = draftCurrent(draft);
  return {
    name: draft.name.trim(),
    direction: draft.direction,
    unit_id: draft.unitId,
    color: draft.color,
    icon: draft.icon,
    start_value: start,
    target_value: parseDecimal(draft.targetText),
    deadline: draft.hasDeadline ? draft.deadline.toISOString() : null,
    frequency: draft.frequency,
    reminder: draft.reminder,
    initial_value: current !== start ? current : null,
    ...nesting,
    items: [],
  };
}

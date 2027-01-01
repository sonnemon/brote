import { describe, expect, it } from 'vitest';

import {
  draftCurrent,
  draftItems,
  draftToInput,
  kindPatch,
  presetPatch,
  validateDraft,
  validateFrom,
  validateSimple,
  validateWhat,
  type GoalDraft,
} from './goalDraft';

const base: GoalDraft = {
  name: 'Bajar de peso',
  direction: 'down',
  unitId: 'kg',
  color: '#C9B6FF',
  icon: 'dumbbell',
  iconAuto: true,
  startText: '85',
  targetText: '72',
  hasProgress: false,
  presetFraction: null,
  currentText: '',
  hasDeadline: false,
  deadline: new Date('2027-01-31T12:00:00Z'),
  frequency: 'weekly',
  reminder: null,
  kind: 'numeric',
  template: null,
  parentId: null,
  itemsText: '',
};

describe('validación', () => {
  it('pide nombre y unidad', () => {
    expect(validateWhat({ ...base, name: '  ' })).toMatch(/nombre/);
    expect(validateWhat({ ...base, unitId: '' })).toMatch(/unidad/);
    expect(validateWhat(base)).toBeNull();
  });
  it('valida el rango según la dirección', () => {
    expect(validateFrom(base)).toBeNull();
    expect(validateFrom({ ...base, targetText: '90' })).toMatch(/menor/);
    expect(validateFrom({ ...base, direction: 'up' })).toMatch(/mayor/);
    expect(validateFrom({ ...base, targetText: '' })).toMatch(/Completa/);
  });
  it('un valor inicial vacío cuenta como 0', () => {
    const up = { ...base, direction: 'up' as const, startText: '  ', targetText: '10' };
    expect(validateFrom(up)).toBeNull();
    expect(draftToInput(up).start_value).toBe(0);
  });
  it('exige un valor actual dentro del rango', () => {
    const custom = { ...base, hasProgress: true };
    expect(validateFrom({ ...custom, currentText: '' })).toMatch(/actual/);
    expect(validateFrom({ ...custom, currentText: '95' })).toMatch(/entre/);
    expect(validateFrom({ ...custom, currentText: '80' })).toBeNull();
  });
});

describe('avance previo', () => {
  it('un atajo precarga el valor y crea primer registro', () => {
    const draft = { ...base, hasProgress: true, presetFraction: 0.5 };
    expect(draftCurrent(draft)).toBe(78.5);
    expect(draftToInput(draft).initial_value).toBe(78.5);
  });
  it('empezar desde el inicial no crea registro', () => {
    expect(draftToInput(base).initial_value).toBeNull();
    expect(draftToInput({ ...base, hasProgress: true, presetFraction: 0 }).initial_value).toBeNull();
  });
  it('sin fecha límite guarda null', () => {
    expect(draftToInput(base).deadline).toBeNull();
  });
  it('guarda el ícono elegido', () => {
    expect(draftToInput({ ...base, icon: 'dumbbell', iconAuto: false }).icon).toBe('dumbbell');
  });
});

describe('plantillas y metas anidadas', () => {
  const simple = { ...base, name: 'AWS', hasDeadline: false };

  it('un libro es una meta numérica de páginas desde 0', () => {
    const draft = { ...base, ...presetPatch('book'), name: 'Clean Code', targetText: '400' };
    expect(validateFrom(draft)).toBeNull();
    expect(draftToInput(draft)).toMatchObject({ kind: 'numeric', template: 'book', unit_id: 'pages', start_value: 0, target_value: 400 });
  });

  it('un curso en % va de 0 a 100', () => {
    const input = draftToInput({ ...base, ...presetPatch('coursePercent'), name: 'Curso' });
    expect(input).toMatchObject({ kind: 'numeric', template: 'course', unit_id: 'percent', start_value: 0, target_value: 100 });
  });

  it('una checklist toma un ítem por línea y su objetivo es la cantidad', () => {
    const draft = { ...simple, ...presetPatch('courseTopics'), itemsText: ' EC2 \n\nS3\nIAM ' };
    expect(draftItems(draft)).toEqual(['EC2', 'S3', 'IAM']);
    expect(draftToInput(draft)).toMatchObject({ kind: 'checklist', template: 'course', start_value: 0, target_value: 3, items: ['EC2', 'S3', 'IAM'] });
    // Se puede crear vacía: los ítems se agregan en su editor.
    expect(validateSimple({ ...draft, itemsText: '  ' })).toBeNull();
    expect(draftToInput({ ...draft, itemsText: '' })).toMatchObject({ target_value: 0, items: [] });
  });

  it('un examen es un hito de 0 a 1', () => {
    expect(draftToInput({ ...simple, ...presetPatch('exam') })).toMatchObject({ kind: 'milestone', template: 'exam', start_value: 0, target_value: 1, direction: 'up' });
  });

  it('una meta principal no tiene recordatorio y guarda su meta principal', () => {
    const input = draftToInput({ ...simple, ...presetPatch('composite'), parentId: 'p', reminder: { weekday: 1, hour: 7, minute: 0 } });
    expect(input).toMatchObject({ kind: 'composite', unit_id: 'percent', target_value: 100, reminder: null, parent_id: 'p' });
  });

  it('las numéricas también llevan su meta principal', () => {
    expect(draftToInput({ ...base, parentId: 'p' })).toMatchObject({ kind: 'numeric', parent_id: 'p', items: [] });
  });
});

describe('nueva meta en una pantalla', () => {
  it('cambiar cómo se mide conserva lo demás y ajusta la unidad', () => {
    expect(kindPatch('checklist', base)).toMatchObject({ kind: 'checklist', template: null });
    expect(kindPatch('composite', base)).toMatchObject({ kind: 'composite', unitId: 'percent', reminder: null, frequency: 'free' });
    const composite = { ...base, kind: 'composite' as const, unitId: 'percent', frequency: 'free' as const };
    expect(kindPatch('numeric', composite)).toMatchObject({ kind: 'numeric', unitId: '', frequency: 'weekly' });
  });

  it('valida según el tipo: rango en las numéricas, solo nombre en las demás', () => {
    expect(validateDraft(base)).toBeNull();
    expect(validateDraft({ ...base, targetText: '90' })).not.toBeNull();
    expect(validateDraft({ ...base, kind: 'checklist', name: 'Curso' })).toBeNull();
    expect(validateDraft({ ...base, kind: 'milestone', name: ' ' })).not.toBeNull();
  });
});

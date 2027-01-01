import { describe, expect, it } from 'vitest';

import bundled from '../data/goal-templates.json';

import { parseCatalog, templateToDraft } from './goalTemplates';

const catalog = (templates: unknown[], categories: unknown[] = [{ id: 'popular', order: 0, i18n: { es: 'Populares', en: 'Popular' } }]) => ({
  version: 7,
  categories,
  templates,
});

const save = {
  id: 'save',
  order: 10,
  categories: ['popular'],
  icon: 'coins',
  named: true,
  kind: 'numeric',
  defaults: { direction: 'up', unit_id: 'pen', start_value: 0, target_value: null, frequency: 'weekly', template: null },
  i18n: { es: { title: 'Ahorrar', hint: 'Número · S/' }, en: { title: 'Save money', hint: 'Number · S/' } },
};

describe('catálogo de plantillas', () => {
  it('la copia que trae la app se lee completa en los dos idiomas', () => {
    for (const lang of ['es', 'en'] as const) {
      const parsed = parseCatalog(bundled, lang);
      expect(parsed?.categories).toHaveLength(5);
      expect(parsed?.templates).toHaveLength(11);
    }
    expect(parseCatalog(bundled, 'en')?.templates.find((t) => t.id === 'book')).toMatchObject({ title: 'Read a book', unitId: 'pages' });
  });

  it('elige el idioma de la app y, si falta, usa otro', () => {
    expect(parseCatalog(catalog([save]), 'en')?.templates[0].title).toBe('Save money');
    const onlySpanish = { ...save, i18n: { es: save.i18n.es } };
    expect(parseCatalog(catalog([onlySpanish]), 'en')?.templates[0].title).toBe('Ahorrar');
  });

  it('descarta lo que esta versión no sabe mostrar, sin fallar', () => {
    const parsed = parseCatalog(
      catalog([
        save,
        { ...save, id: 'habit', kind: 'streak' },
        { ...save, id: 'untitled', i18n: { fr: { title: 'Épargner' } } },
        { ...save, id: 'orphan', categories: ['missing'] },
      ]),
      'es',
    );
    expect(parsed?.templates.map((t) => t.id)).toEqual(['save']);
    expect(parseCatalog({ nope: true }, 'es')).toBeNull();
  });

  it('ordena por order', () => {
    const parsed = parseCatalog(catalog([{ ...save, id: 'b', order: 20 }, { ...save, id: 'a', order: 5 }]), 'es');
    expect(parsed?.templates.map((t) => t.id)).toEqual(['a', 'b']);
  });
});

describe('plantilla a borrador', () => {
  const parsed = parseCatalog(bundled, 'es')!;
  const find = (id: string) => parsed.templates.find((t) => t.id === id)!;

  it('usa el título como nombre, salvo que ya hayas escrito uno', () => {
    expect(templateToDraft(find('save'), '')).toMatchObject({ kind: 'numeric', unitId: 'pen', name: 'Ahorrar', startText: '0', targetText: '' });
    expect(templateToDraft(find('save'), ' Viaje a Cusco ')).toMatchObject({ name: 'Viaje a Cusco' });
    expect(templateToDraft(find('project'), '')).toMatchObject({ kind: 'composite', name: '', unitId: 'percent', frequency: 'free' });
  });

  it('lleva dirección, valores y la etiqueta de plantilla', () => {
    expect(templateToDraft(find('weight'), '')).toMatchObject({ direction: 'down', unitId: 'kg', startText: '0', icon: 'dumbbell' });
    expect(templateToDraft(find('coursePercent'), '')).toMatchObject({ template: 'course', unitId: 'percent', targetText: '100' });
    expect(templateToDraft(find('courseTopics'), '')).toMatchObject({ kind: 'checklist', template: 'course', unitId: 'topics' });
  });
});

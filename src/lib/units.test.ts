import { describe, expect, it } from 'vitest';

import bundled from '../data/units.json';

import {
  customUnitId,
  isCustomUnitId,
  normalizeUnitName,
  parseUnitCatalog,
  resolveUnit,
  resolveUnitText,
  uuidv5,
} from './units';

describe('uuidv5', () => {
  it('coincide con la implementación estándar', () => {
    // python3 -c "import uuid; print(uuid.uuid5(uuid.NAMESPACE_DNS, 'python.org'))"
    expect(uuidv5('python.org', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe('886313e1-3b8a-5372-9b90-0c9aee199e5d');
  });

  it('da el mismo id que brote-api para una unidad propia', () => {
    expect(customUnitId('Vasos  de agua ')).toBe('76b718cb-6ae3-5ace-af86-00d52938dcd4');
    expect(customUnitId('repeticiones')).toBe('55568096-03b8-56fc-88db-ae9e9f65ce65');
  });
});

describe('catálogo de unidades', () => {
  it('el catálogo incluido se entiende completo en los dos idiomas', () => {
    const es = parseUnitCatalog(bundled, 'es')!;
    const en = parseUnitCatalog(bundled, 'en')!;
    expect(es.units).toHaveLength(bundled.units.length);
    expect(es.groups).toHaveLength(bundled.groups.length);
    expect(es.units.find((u) => u.id === 'pages')?.symbol).toBe('páginas');
    expect(en.units.find((u) => u.id === 'pages')?.symbol).toBe('pages');
  });

  it('ningún símbolo o nombre se repite entre unidades (el mapeo del texto viejo es unívoco)', () => {
    const owner = new Map<string, string>();
    for (const unit of bundled.units) {
      for (const texts of Object.values(unit.i18n)) {
        for (const key of [texts.symbol, texts.name]) {
          const k = normalizeUnitName(key);
          expect(owner.get(k) ?? unit.id, `${key} en ${unit.id}`).toBe(unit.id);
          owner.set(k, unit.id);
        }
      }
    }
  });

  it('descarta unidades de grupos desconocidos y cae a inglés', () => {
    const catalog = parseUnitCatalog(
      {
        version: 3,
        groups: [{ id: 'g', order: 1, i18n: { en: 'Group' } }],
        units: [
          { id: 'a', group: 'g', order: 2, i18n: { en: { symbol: 'a', name: 'A' } } },
          { id: 'b', group: 'nope', order: 1, i18n: { en: { symbol: 'b', name: 'B' } } },
        ],
      },
      'es',
    )!;
    expect(catalog.units.map((u) => u.id)).toEqual(['a']);
    expect(catalog.groups[0].title).toBe('Group');
  });
});

describe('unidades escritas como texto', () => {
  it('reconoce las del catálogo por símbolo o nombre en cualquier idioma', () => {
    expect(resolveUnitText('S/', bundled)).toEqual({ kind: 'general', id: 'pen' });
    expect(resolveUnitText('KG', bundled)).toEqual({ kind: 'general', id: 'kg' });
    expect(resolveUnitText('horas', bundled)).toEqual({ kind: 'general', id: 'hours' });
    expect(resolveUnitText('Pages', bundled)).toEqual({ kind: 'general', id: 'pages' });
    expect(resolveUnitText('hito', bundled)).toEqual({ kind: 'general', id: 'milestone' });
  });

  it('lo demás es una unidad propia con id fijo', () => {
    const custom = resolveUnitText(' Repeticiones ', bundled);
    expect(custom).toEqual({ kind: 'custom', id: '55568096-03b8-56fc-88db-ae9e9f65ce65', name: 'Repeticiones' });
    expect(resolveUnitText('vasos de agua', bundled)).toEqual({ kind: 'general', id: 'glasses' });
    expect(isCustomUnitId(custom.id)).toBe(true);
    expect(isCustomUnitId('kg')).toBe(false);
  });

  it('muestra la etiqueta, el prefijo y el paso de cada meta', () => {
    const catalog = parseUnitCatalog(bundled, 'es')!;
    const custom = new Map([[customUnitId('reps'), 'reps']]);
    expect(resolveUnit('pen', catalog, custom)).toEqual({ label: 'S/', prefix: true, step: 10 });
    expect(resolveUnit('kg', catalog, custom)).toEqual({ label: 'kg', prefix: false, step: 0.1 });
    expect(resolveUnit(customUnitId('reps'), catalog, custom)).toEqual({ label: 'reps', prefix: false, step: 1 });
  });
});

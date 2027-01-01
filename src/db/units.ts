import { useMemo, useSyncExternalStore } from 'react';

import bundled from '../data/units.json';
import { getLang, subscribeLang } from '../i18n';
import { setPrefixUnits } from '../lib/format';
import { parseUnitCatalog, resolveUnit, type CustomUnit, type ResolvedUnit, type UnitCatalog } from '../lib/units';

import { createRemoteCatalog } from './remoteCatalog';
import { selectCustomUnits } from './repo';

/**
 * Unidades: el catálogo general (GET /v1/units, con copia en la app) y las propias del usuario
 * (tabla custom_units, sincronizada). Las escrituras van por el store de metas (createCustomUnit).
 */
const catalog = createRemoteCatalog({
  cacheKey: 'units.catalog',
  path: '/v1/units',
  bundled,
  isValid: (raw, lang) => parseUnitCatalog(raw, lang) !== null,
});

export const refreshUnitCatalog = catalog.refresh;
export const subscribeUnitCatalog = catalog.subscribe;
export const getRawUnitCatalog = catalog.get;

let parsed: { raw: unknown; lang: string; value: UnitCatalog } | null = null;

/** Catálogo en el idioma de la app (se recalcula solo si cambió el catálogo o el idioma). */
export function getUnitCatalog(): UnitCatalog {
  const raw = catalog.get();
  const lang = getLang();
  if (parsed && parsed.raw === raw && parsed.lang === lang) return parsed.value;
  const value = parseUnitCatalog(raw, lang) ?? parseUnitCatalog(bundled, lang)!;
  parsed = { raw, lang, value };
  setPrefixUnits(value.units.filter((unit) => unit.prefix).map((unit) => unit.symbol));
  return value;
}

// --- Unidades propias ----------------------------------------------------------

let custom: CustomUnit[] = selectCustomUnits();
const customListeners = new Set<() => void>();

/** Relee las unidades propias (tras crear una o tras un sync) y avisa si cambiaron. */
export function reloadCustomUnits(): CustomUnit[] {
  const next = selectCustomUnits();
  const changed = next.length !== custom.length || next.some((unit, i) => unit.id !== custom[i].id || unit.name !== custom[i].name);
  if (changed) {
    custom = next;
    customListeners.forEach((listener) => listener());
  }
  return custom;
}

function subscribeCustom(listener: () => void) {
  customListeners.add(listener);
  return () => {
    customListeners.delete(listener);
  };
}

const getCustom = () => custom;

/** Etiqueta, prefijo y paso de cada unidad, para pintar las metas. */
export function unitResolver(): (unitId: string) => ResolvedUnit {
  const current = getUnitCatalog();
  const names = new Map(reloadCustomUnits().map((unit) => [unit.id, unit.name]));
  return (unitId) => resolveUnit(unitId, current, names);
}

/** Catálogo general y unidades propias, para la hoja de elegir unidad. */
export function useUnits(): { catalog: UnitCatalog; custom: CustomUnit[] } {
  const raw = useSyncExternalStore(catalog.subscribe, catalog.get);
  const lang = useSyncExternalStore(subscribeLang, getLang);
  const customUnits = useSyncExternalStore(subscribeCustom, getCustom);
  // raw y lang cambian lo que devuelve getUnitCatalog.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const current = useMemo(() => getUnitCatalog(), [raw, lang]);
  return { catalog: current, custom: customUnits };
}

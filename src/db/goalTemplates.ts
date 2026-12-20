import { useMemo, useSyncExternalStore } from 'react';

import bundled from '../data/goal-templates.json';
import { getLang, subscribeLang } from '../i18n';
import { parseCatalog, type TemplateCatalog } from '../lib/goalTemplates';

import { cloudConfig } from './cloud';
import { getKv, setKv } from './repo';

/**
 * Catálogo de plantillas de Nueva meta. Se guarda tal como lo manda la API (con todos los idiomas) y se lee en el
 * idioma de la app al pintar, así cambiar de idioma no pide descargar nada. Sin copia guardada, o si la guardada
 * no sirve, se usa la que trae la app.
 */

const CACHE_KEY = 'goalTemplates.catalog';
/** No se vuelve a pedir antes de esto en la misma sesión: la lista cambia poco. */
const REFRESH_EVERY = 6 * 60 * 60 * 1000;

let raw: unknown = readCache();
/** Si `raw` ya vino de la API: la primera descarga se guarda aunque tenga la misma versión que la copia de la app. */
let downloaded = getKv(CACHE_KEY) !== null;
let fetchedAt = 0;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function readCache(): unknown {
  try {
    const cached = getKv(CACHE_KEY);
    if (cached) return JSON.parse(cached);
  } catch {
    // Copia dañada: se usa la de la app.
  }
  return bundled;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getRaw = () => raw;
const versionOf = (value: unknown) =>
  typeof value === 'object' && value !== null && typeof (value as { version?: unknown }).version === 'number'
    ? (value as { version: number }).version
    : -1;

/** Plantillas en el idioma de la app. Se vuelve a pintar al cambiar el idioma o al llegar una lista nueva. */
export function useGoalTemplates(): TemplateCatalog {
  const current = useSyncExternalStore(subscribe, getRaw);
  const lang = useSyncExternalStore(subscribeLang, getLang);
  return useMemo(() => parseCatalog(current, lang) ?? parseCatalog(bundled, lang)!, [current, lang]);
}

/**
 * Pide la lista a brote-api y la guarda si cambió. La ruta es pública (el catálogo es igual para todos), así que
 * también llega a quien usa la app sin cuenta. Sin red o con una respuesta que no se entiende, se queda con la que había.
 */
export function refreshGoalTemplates(): Promise<void> {
  if (!cloudConfig.apiUrl) return Promise.resolve();
  if (inFlight) return inFlight;
  if (Date.now() - fetchedAt < REFRESH_EVERY) return Promise.resolve();
  inFlight = (async () => {
    try {
      const response = await fetch(`${cloudConfig.apiUrl}/v1/goal-templates`, { headers: { Accept: 'application/json' } });
      if (!response.ok) return;
      const next: unknown = await response.json();
      fetchedAt = Date.now();
      if (!parseCatalog(next, getLang()) || (downloaded && versionOf(next) === versionOf(raw))) return;
      raw = next;
      downloaded = true;
      setKv(CACHE_KEY, JSON.stringify(next));
      listeners.forEach((listener) => listener());
    } catch {
      // Se reintenta la próxima vez que se abra Nueva meta.
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

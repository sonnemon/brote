import { getLang, type Lang } from '../i18n';

import { cloudConfig } from './cloud';
import { getKv, setKv } from './repo';

/**
 * Un catálogo igual para todos que sirve brote-api en una ruta pública (plantillas, unidades). Se guarda
 * tal como llega (con todos los idiomas) y se lee en el idioma de la app al usarlo, así cambiar de idioma
 * no pide descargar nada. Sin copia guardada, o si la guardada no sirve, se usa la que trae la app.
 */
export type RemoteCatalog = {
  /** El catálogo crudo vigente. */
  get(): unknown;
  subscribe(listener: () => void): () => void;
  /** Lo pide a la API y lo guarda si cambió la versión. Sin red se queda con el que había. */
  refresh(): Promise<void>;
};

/** No se vuelve a pedir antes de esto en la misma sesión: los catálogos cambian poco. */
const REFRESH_EVERY = 6 * 60 * 60 * 1000;

const versionOf = (value: unknown) =>
  typeof value === 'object' && value !== null && typeof (value as { version?: unknown }).version === 'number'
    ? (value as { version: number }).version
    : -1;

export function createRemoteCatalog(options: {
  cacheKey: string;
  path: string;
  bundled: unknown;
  /** Si la respuesta se entiende (si no, se ignora). */
  isValid: (raw: unknown, lang: Lang) => boolean;
}): RemoteCatalog {
  const { cacheKey, path, bundled, isValid } = options;

  const readCache = (): unknown => {
    try {
      const cached = getKv(cacheKey);
      // Una copia más vieja que la de la app (de antes de actualizarla) no sirve: puede tener otra forma.
      if (cached && versionOf(JSON.parse(cached)) >= versionOf(bundled)) return JSON.parse(cached);
    } catch {
      // Copia dañada: se usa la de la app.
    }
    return bundled;
  };

  let raw: unknown = readCache();
  /** Si `raw` ya vino de la API: la primera descarga se guarda aunque tenga la misma versión que la copia de la app. */
  let downloaded = raw !== bundled;
  let fetchedAt = 0;
  let inFlight: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  return {
    get: () => raw,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh() {
      if (!cloudConfig.apiUrl) return Promise.resolve();
      if (inFlight) return inFlight;
      if (Date.now() - fetchedAt < REFRESH_EVERY) return Promise.resolve();
      inFlight = (async () => {
        try {
          const response = await fetch(`${cloudConfig.apiUrl}${path}`, { headers: { Accept: 'application/json' } });
          if (!response.ok) return;
          const next: unknown = await response.json();
          fetchedAt = Date.now();
          if (!isValid(next, getLang()) || versionOf(next) < versionOf(bundled)) return;
          if (downloaded && versionOf(next) === versionOf(raw)) return;
          raw = next;
          downloaded = true;
          setKv(cacheKey, JSON.stringify(next));
          listeners.forEach((listener) => listener());
        } catch {
          // Se reintenta la próxima vez.
        } finally {
          inFlight = null;
        }
      })();
      return inFlight;
    },
  };
}

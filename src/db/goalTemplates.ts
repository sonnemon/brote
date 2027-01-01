import { useMemo, useSyncExternalStore } from 'react';

import bundled from '../data/goal-templates.json';
import { getLang, subscribeLang } from '../i18n';
import { parseCatalog, type TemplateCatalog } from '../lib/goalTemplates';

import { createRemoteCatalog } from './remoteCatalog';

/** Catálogo de plantillas de Nueva meta (GET /v1/goal-templates). */
const templates = createRemoteCatalog({
  cacheKey: 'goalTemplates.catalog',
  path: '/v1/goal-templates',
  bundled,
  isValid: (raw, lang) => parseCatalog(raw, lang) !== null,
});

/** Plantillas en el idioma de la app. Se vuelve a pintar al cambiar el idioma o al llegar una lista nueva. */
export function useGoalTemplates(): TemplateCatalog {
  const current = useSyncExternalStore(templates.subscribe, templates.get);
  const lang = useSyncExternalStore(subscribeLang, getLang);
  return useMemo(() => parseCatalog(current, lang) ?? parseCatalog(bundled, lang)!, [current, lang]);
}

export const refreshGoalTemplates = templates.refresh;

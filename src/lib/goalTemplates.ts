import type { Lang } from '../i18n';
import type { GoalDraft } from './goalDraft';
import type { GoalKind, GoalTemplate } from './nesting';
import type { Direction, Frequency } from './progress';

/**
 * Plantillas de Nueva meta (las metas listas de la lista). Vienen de GET /v1/goal-templates para poder agregarlas
 * sin sacar otra versión de la app; la app trae una copia (src/data/goal-templates.json) para el primer arranque,
 * sin conexión o sin cuenta. Los textos vienen en todos los idiomas y la app elige el suyo.
 */

type Texts = { title: string; hint: string };

export type TemplateCategory = { id: string; order: number; title: string };

export type GoalTemplateDef = {
  id: string;
  order: number;
  categories: string[];
  icon: string;
  /** Si el título sirve de nombre inicial de la meta. */
  named: boolean;
  kind: GoalKind;
  title: string;
  hint: string;
  /** Id de la unidad del catálogo (kg, pen…). */
  unitId: string | null;
  direction: Direction | null;
  /** null: lo llena el usuario. */
  startValue: number | null;
  targetValue: number | null;
  frequency: Frequency | null;
  template: GoalTemplate;
};

export type TemplateCatalog = { version: number; categories: TemplateCategory[]; templates: GoalTemplateDef[] };

const KINDS: readonly GoalKind[] = ['numeric', 'checklist', 'milestone', 'composite'];
const DIRECTIONS: readonly Direction[] = ['up', 'down'];
const FREQUENCIES: readonly Frequency[] = ['daily', 'weekly', 'free'];
const TEMPLATES: readonly NonNullable<GoalTemplate>[] = ['course', 'book', 'exam'];
/** Si falta el idioma de la app se usa el siguiente; si no hay ninguno, la plantilla no se muestra. */
const FALLBACK: readonly Lang[] = ['en', 'es'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | null =>
  values.includes(value as T) ? (value as T) : null;
const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/** Los textos del idioma de la app, o del primero que haya. */
export function pickLanguage<T>(i18n: unknown, lang: Lang, read: (value: unknown) => T | null): T | null {
  if (!isRecord(i18n)) return null;
  for (const candidate of [lang, ...FALLBACK]) {
    const value = read(i18n[candidate]);
    if (value !== null) return value;
  }
  return null;
}

const readTexts = (value: unknown): Texts | null => {
  if (!isRecord(value)) return null;
  const title = text(value.title);
  if (!title) return null;
  return { title, hint: text(value.hint) ?? '' };
};

/**
 * Convierte la respuesta de la API en el catálogo para la app. Es tolerante: descarta lo que esta versión no sabe
 * mostrar (un tipo de medida nuevo, un idioma que falta) en vez de fallar, para que las plantillas nuevas no rompan
 * las versiones viejas. null si la respuesta no tiene la forma esperada.
 */
export function parseCatalog(raw: unknown, lang: Lang): TemplateCatalog | null {
  if (!isRecord(raw) || !Array.isArray(raw.categories) || !Array.isArray(raw.templates)) return null;

  const categories = raw.categories
    .map((category): TemplateCategory | null => {
      if (!isRecord(category)) return null;
      const id = text(category.id);
      const title = pickLanguage(category.i18n, lang, text);
      if (!id || !title) return null;
      return { id, order: finite(category.order) ?? 0, title };
    })
    .filter((category): category is TemplateCategory => category !== null)
    .sort((a, b) => a.order - b.order);
  const known = new Set(categories.map((category) => category.id));

  const templates = raw.templates
    .map((template): GoalTemplateDef | null => {
      if (!isRecord(template)) return null;
      const id = text(template.id);
      const kind = oneOf(KINDS, template.kind);
      const texts = pickLanguage(template.i18n, lang, readTexts);
      if (!id || !kind || !texts) return null;
      const defaults = isRecord(template.defaults) ? template.defaults : {};
      const categoryIds = Array.isArray(template.categories)
        ? template.categories.filter((category): category is string => typeof category === 'string' && known.has(category))
        : [];
      return {
        id,
        order: finite(template.order) ?? 0,
        categories: categoryIds,
        icon: text(template.icon) ?? '',
        named: template.named === true,
        kind,
        title: texts.title,
        hint: texts.hint,
        unitId: text(defaults.unit_id),
        direction: oneOf(DIRECTIONS, defaults.direction),
        startValue: finite(defaults.start_value),
        targetValue: finite(defaults.target_value),
        frequency: oneOf(FREQUENCIES, defaults.frequency),
        template: oneOf(TEMPLATES, defaults.template),
      };
    })
    .filter((template): template is GoalTemplateDef => template !== null && template.categories.length > 0)
    .sort((a, b) => a.order - b.order);

  return { version: finite(raw.version) ?? 0, categories, templates };
}

const numberText = (value: number | null) => (value === null ? '' : String(value));

/**
 * El borrador que deja una plantilla. Solo pisa lo que la plantilla trae: lo demás queda como una meta desde cero.
 * El nombre que el usuario ya escribió gana sobre el título.
 */
export function templateToDraft(template: GoalTemplateDef, typedName: string): Partial<GoalDraft> {
  const typed = typedName.trim();
  const patch: Partial<GoalDraft> = {
    kind: template.kind,
    template: template.template,
    name: typed || (template.named ? template.title : ''),
  };
  if (template.icon) Object.assign(patch, { icon: template.icon, iconAuto: false });
  if (template.unitId !== null) patch.unitId = template.unitId;
  if (template.frequency) patch.frequency = template.frequency;
  if (template.kind === 'composite') Object.assign(patch, { unitId: 'percent', frequency: 'free', reminder: null });
  if (template.kind === 'numeric') {
    patch.direction = template.direction ?? 'up';
    patch.startText = numberText(template.startValue ?? 0);
    patch.targetText = numberText(template.targetValue);
  }
  return patch;
}

/**
 * Unidades de las metas. Una meta guarda `unit_id`: el id de una unidad del catálogo general (kg, km,
 * pen…), que sirve brote-api en /v1/units, o el UUID de una unidad propia del usuario (custom_units).
 *
 * El id de una unidad propia sale de su nombre (uuidv5 del nombre normalizado): así la migración del
 * texto viejo en el celular y en el servidor dan el mismo id, y crear dos veces "vasos" no la duplica.
 */

export type UnitGroup = { id: string; order: number; title: string };

export type UnitDef = {
  id: string;
  group: string;
  order: number;
  /** Se escribe antes del número ("S/ 300"). */
  prefix: boolean;
  /** Paso de los botones − / + al registrar. */
  step: number;
  /** Aparece en la lista para elegir (el hito no). */
  selectable: boolean;
  symbol: string;
  name: string;
};

export type UnitCatalog = { version: number; groups: UnitGroup[]; units: UnitDef[] };

export type CustomUnit = { id: string; name: string };

/** Lo que hace falta para mostrar y registrar en una meta. */
export type ResolvedUnit = { label: string; prefix: boolean; step: number };

const LANGS_FALLBACK = ['en', 'es'];
export const CUSTOM_UNIT_MAX = 24;

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

function pick<T>(i18n: unknown, lang: string, read: (value: unknown) => T | null): T | null {
  if (!isObj(i18n)) return null;
  for (const key of [lang, ...LANGS_FALLBACK]) {
    const value = read(i18n[key]);
    if (value !== null) return value;
  }
  return null;
}

/** Catálogo en el idioma de la app. Tolerante: descarta lo que no entiende; null si la forma no sirve. */
export function parseUnitCatalog(raw: unknown, lang: string): UnitCatalog | null {
  if (!isObj(raw) || !Array.isArray(raw.groups) || !Array.isArray(raw.units)) return null;
  const groups: UnitGroup[] = [];
  for (const g of raw.groups) {
    if (!isObj(g) || typeof g.id !== 'string') continue;
    const title = pick(g.i18n, lang, text);
    if (title) groups.push({ id: g.id, order: typeof g.order === 'number' ? g.order : 0, title });
  }
  const known = new Set(groups.map((g) => g.id));
  const units: UnitDef[] = [];
  for (const u of raw.units) {
    if (!isObj(u) || typeof u.id !== 'string' || typeof u.group !== 'string' || !known.has(u.group)) continue;
    const texts = pick(u.i18n, lang, (value) => {
      if (!isObj(value)) return null;
      const symbol = text(value.symbol);
      return symbol ? { symbol, name: text(value.name) ?? symbol } : null;
    });
    if (!texts) continue;
    units.push({
      id: u.id,
      group: u.group,
      order: typeof u.order === 'number' ? u.order : 0,
      prefix: u.prefix === true,
      step: typeof u.step === 'number' && u.step > 0 ? u.step : 1,
      selectable: u.selectable !== false,
      ...texts,
    });
  }
  if (units.length === 0) return null;
  groups.sort((a, b) => a.order - b.order);
  units.sort((a, b) => a.order - b.order);
  return { version: typeof raw.version === 'number' ? raw.version : 0, groups, units };
}

/** Clave para comparar nombres de unidades: "  Vasos  de Agua" y "vasos de agua" son la misma. */
export function normalizeUnitName(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Todos los símbolos y nombres, en todos los idiomas, de cada unidad del catálogo crudo. */
function catalogKeys(raw: unknown): Map<string, string> {
  const keys = new Map<string, string>();
  if (!isObj(raw) || !Array.isArray(raw.units)) return keys;
  for (const u of raw.units) {
    if (!isObj(u) || typeof u.id !== 'string' || !isObj(u.i18n)) continue;
    for (const value of Object.values(u.i18n)) {
      if (!isObj(value)) continue;
      for (const key of [value.symbol, value.name]) {
        if (typeof key === 'string' && key.trim() !== '' && !keys.has(normalizeUnitName(key)))
          keys.set(normalizeUnitName(key), u.id);
      }
    }
  }
  return keys;
}

/**
 * Una unidad escrita como texto (metas de versiones viejas, o lo que escribe el usuario al crear la
 * suya): la del catálogo si coincide con un símbolo o nombre en cualquier idioma; si no, una propia.
 */
export function resolveUnitText(
  name: string,
  rawCatalog: unknown,
): { kind: 'general'; id: string } | { kind: 'custom'; id: string; name: string } {
  const general = catalogKeys(rawCatalog).get(normalizeUnitName(name));
  if (general) return { kind: 'general', id: general };
  // El id sale del texto completo; el nombre guardado se corta a 24 caracteres, igual que en brote-api.
  const clean = name.normalize('NFC').trim().replace(/\s+/g, ' ');
  return { kind: 'custom', id: customUnitId(clean), name: [...clean].slice(0, CUSTOM_UNIT_MAX).join('').trim() };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isCustomUnitId = (id: string) => UUID_RE.test(id);

/** Etiqueta, prefijo y paso de una meta; si la unidad no se conoce (aún no llegó), sin etiqueta. */
export function resolveUnit(unitId: string, catalog: UnitCatalog, custom: ReadonlyMap<string, string>): ResolvedUnit {
  const general = catalog.units.find((u) => u.id === unitId);
  if (general) return { label: general.symbol, prefix: general.prefix, step: general.step };
  return { label: custom.get(unitId) ?? '', prefix: false, step: 1 };
}

// --- uuidv5 ------------------------------------------------------------------

/** Espacio de nombres de las unidades propias. Es el mismo en brote-api: no cambiarlo. */
export const CUSTOM_UNIT_NAMESPACE = '5b9de16e-5007-4c91-a0bd-97e9017348af';

export function customUnitId(name: string): string {
  return uuidv5(normalizeUnitName(name), CUSTOM_UNIT_NAMESPACE);
}

function utf8(value: string): number[] {
  const bytes: number[] = [];
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return bytes;
}

function sha1(input: number[]): number[] {
  const bytes = [...input, 0x80];
  while (bytes.length % 64 !== 56) bytes.push(0);
  const bits = input.length * 8;
  bytes.push(0, 0, 0, 0, (bits >>> 24) & 255, (bits >>> 16) & 255, (bits >>> 8) & 255, bits & 255);
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Array<number>(80);
  const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3];
    }
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      const [f, k] =
        i < 20
          ? [(b & c) | (~b & d), 0x5a827999]
          : i < 40
            ? [b ^ c ^ d, 0x6ed9eba1]
            : i < 60
              ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc]
              : [b ^ c ^ d, 0xca62c1d6];
      const t = (rotl(a, 5) + f + e + k + w[i]) | 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = t;
    }
    h[0] = (h[0] + a) | 0;
    h[1] = (h[1] + b) | 0;
    h[2] = (h[2] + c) | 0;
    h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0;
  }
  return h.flatMap((x) => [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]);
}

export function uuidv5(name: string, namespace: string): string {
  const ns = namespace.replace(/-/g, '').match(/../g)!.map((hex) => parseInt(hex, 16));
  const hash = sha1([...ns, ...utf8(name)]).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

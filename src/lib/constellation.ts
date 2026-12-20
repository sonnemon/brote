/**
 * Constelación: tú en el centro y tus metas alrededor, en racimos. Cada meta de primer nivel (principal o suelta) va
 * alrededor tuyo, en su propio tramo del círculo, y sus sub-metas van alrededor de ella, abiertas hacia afuera.
 *
 * El acomodo se calcula en puntos de pantalla para el área libre: cada estrella busca el mejor lugar libre cerca de su
 * meta, sin encimarse con otras ni con sus nombres, con trazos que no pasan por otras estrellas, y atraída hacia el
 * centro con la forma de la pantalla (más ancho en horizontal, más alto en vertical). Así entra todo lo que se pueda;
 * lo que no, queda cerca del borde. Si sobra espacio, el dibujo se abre un poco.
 */

import { dialBox } from './dial';
import { weightedProgress } from './nesting';

export type ConstellationInput = {
  id: string;
  parent_id: string | null;
  /** Se usa para medir el ancho de su nombre. */
  name: string;
};

/** Caja de una pieza del mapa respecto de su centro, en puntos de pantalla. */
export type Box = { left: number; right: number; top: number; bottom: number };

/** Nebulosa detrás de una meta con sub-metas: el racimo se lee como su propia constelación. */
export type Aura = { x: number; y: number; r: number };

export type StarNode = {
  id: string;
  /** null en las metas de primer nivel, que van alrededor tuyo. */
  parentId: string | null;
  depth: number;
  x: number;
  y: number;
  /** Solo en las metas con sub-metas. */
  aura: Aura | null;
};

export type Constellation = {
  nodes: StarNode[];
  /** Lo que ocupa el dibujo entero (estrellas, nombres y tu orbe), con tu centro en (0, 0). */
  bounds: Box;
};

/** Radio del dial de cada meta en el mapa. */
export const STAR_RADIUS = 27;
const STAR_DIAL = dialBox(STAR_RADIUS);
/** Nombre debajo del dial, como en los estilos del mapa: separación, alto y ancho (estimado por letra, con relleno). */
const LABEL_GAP = 6;
const LABEL_HEIGHT = 26;
export const LABEL_MAX_WIDTH = 160;
const LABEL_CHAR = 7;
const LABEL_PADDING = 20;
/** Tu orbe con su anillo (94 puntos) y el porcentaje debajo. */
export const CENTER_BOX: Box = { left: -47, right: 47, top: -47, bottom: 75 };

/** Aire mínimo entre dos piezas. */
const GAP_X = 14;
const GAP_Y = 10;
/** Ningún trazo pasa sobre otro dial (ni sobre tu orbe): parecería que esas metas están unidas. */
const DIAL_CLEAR = STAR_DIAL / 2 + 5;
const CENTER_CLEAR = 50;
/** Margen con el que se mide si un trazo pasa detrás de un nombre. */
const LINK_INSET = 2;
/** Abanico de las sub-metas alrededor de su meta: tanto por sub-meta, hasta un máximo que deja libre el lado de su meta. */
const FAN_PER_CHILD = (70 * Math.PI) / 180;
const FAN_MAX = (200 * Math.PI) / 180;

/*
 * Costo de cada lugar posible (el más bajo gana). Las distancias se miden antes de estirar con la forma de la pantalla.
 * - La distancia a su meta, más cara cuanto más se aleja de la dirección hacia afuera (AWAY_COST).
 * - La atracción al centro (CENTER_PULL): qué tan cerca del borde de la pantalla quedaría su caja.
 * - Salirse del tramo de su racimo (SECTOR_COST, con SECTOR_SLACK de tolerancia): mantiene juntos los racimos.
 * - Cruzar otro trazo (CROSS_COST) o pasar detrás de un nombre (LABEL_COST): se permite, pero se evita.
 */
const AWAY_COST = 0.4;
const CENTER_PULL = 1.2;
const SECTOR_COST = 1;
const SECTOR_SLACK = 0.15;
const CROSS_COST = 150;
const LABEL_COST = 75;
/** Al elegir entre acomodos, cada trazo cruzado o detrás de un nombre cuenta como si el dibujo entrara este tanto peor. */
const DEFECT_WEIGHT = 0.02;

/** El dibujo se arma para el área libre vista con el mapa algo alejado (como al entrar si no entra todo). */
const PLAN_SCALE = 0.85;
/** Si sobra espacio, el dibujo se abre hasta este factor. */
const EXPAND_MAX = 1.3;
/**
 * Lo que tapan los controles sobre el mapa (los botones de zoom): si al entrar quedaría una estrella debajo, se arma de
 * nuevo con ese rincón ocupado o se busca otro lugar para esa estrella, hasta AVOID_PASSES veces porque la cámara se
 * mueve un poco con cada cambio. Solo se acepta si al entrar se ven al menos tantas estrellas enteras como antes y el
 * mapa no se aleja más de AVOID_SHRINK. AVOID_GAP es el aire mínimo en pantalla.
 */
const AVOID_PASSES = 2;
const AVOID_SHRINK = 0.03;
const AVOID_GAP = 4;
/** Sin tramo: la estrella puede ir hacia cualquier lado. */
const ANYWHERE: Sector = { from: -4 * Math.PI, to: 4 * Math.PI };
/** La primera meta de primer nivel queda arriba si da igual (−90°), y las demás siguen en sentido horario. */
const PREFERRED_START = -Math.PI / 2;
/** Orientaciones que se prueban a grandes rasgos y cuántas de las mejores se arman con detalle. */
const TRIES = 12;
const FINALISTS = 3;
/** Búsqueda del lugar de cada estrella: direcciones, paso de la distancia y cuánto más lejos se sigue buscando. */
type Search = { angles: number; step: number; band: number };
const COARSE: Search = { angles: 16, step: 10, band: 50 };
const FINE: Search = { angles: 36, step: 5, band: Infinity };
const SEARCH_START = 40;
const SEARCH_LIMIT = 5000;
const MAX_DEPTH = 8;

/** Caja de una estrella: su dial y, debajo, su nombre. */
export function starBox(name: string): Box {
  const label = Math.min(LABEL_MAX_WIDTH, name.length * LABEL_CHAR + LABEL_PADDING);
  const half = Math.max(STAR_DIAL, label) / 2;
  return { left: -half, right: half, top: -STAR_DIAL / 2, bottom: STAR_DIAL / 2 + LABEL_GAP + LABEL_HEIGHT };
}

/** La caja del nombre de una estrella, debajo del dial. */
function labelBox(box: Box): Box {
  return { left: box.left, right: box.right, top: STAR_DIAL / 2 + LABEL_GAP, bottom: box.bottom };
}

type Point = { x: number; y: number };
/** Una pieza ya ubicada: su caja, el radio de su dial (que ningún trazo cruza) y la caja de su nombre. */
type Piece = Point & { box: Box; clear: number; label: Box | null };
type Segment = { a: Point; b: Point };
/** El área para la que se arma el dibujo y cómo se estiran las distancias con su forma. */
type Frame = { width: number; height: number; sx: number; sy: number };
/** Tramo del círculo alrededor tuyo que le toca a un racimo (ángulos antes de estirar). */
type Sector = { from: number; to: number };

type Tree = {
  kids: Map<string | null, string[]>;
  size: Map<string, number>;
  box: Map<string, Box>;
};

/** Si el segmento a–b pasa a menos de `r` del punto c. */
function passesNear(a: Point, b: Point, c: Point, r: number): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.min(Math.max(((c.x - a.x) * dx + (c.y - a.y) * dy) / length, 0), 1);
  return Math.hypot(a.x + t * dx - c.x, a.y + t * dy - c.y) < r;
}

/** Si el segmento a–b atraviesa la caja `box` puesta en `at` (achicada LINK_INSET por lado). */
function cuts(a: Point, b: Point, at: Point, box: Box): boolean {
  const x0 = at.x + box.left + LINK_INSET;
  const x1 = at.x + box.right - LINK_INSET;
  const y0 = at.y + box.top + LINK_INSET;
  const y1 = at.y + box.bottom - LINK_INSET;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  // Recorte de Liang–Barsky: el tramo del segmento que queda dentro de la caja.
  for (const [p, q] of [
    [-dx, a.x - x0],
    [dx, x1 - a.x],
    [-dy, a.y - y0],
    [dy, y1 - a.y],
  ]) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

/** Si dos segmentos se cruzan (compartir un extremo no cuenta). */
function crosses(p: Segment, q: Segment): boolean {
  const side = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return side(q.a, q.b, p.a) * side(q.a, q.b, p.b) < 0 && side(p.a, p.b, q.a) * side(p.a, p.b, q.b) < 0;
}

/** Cuánto se sale un punto del tramo de su racimo: la distancia (antes de estirar) que tendría que recorrer para volver. */
function outside(point: Point, sector: Sector, frame: Frame): number {
  const u = point.x / frame.sx;
  const v = point.y / frame.sy;
  const mid = (sector.from + sector.to) / 2;
  const half = (sector.to - sector.from) / 2 + SECTOR_SLACK;
  const delta = Math.atan2(v, u) - mid;
  const excess = Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) - half;
  return excess > 0 ? SECTOR_COST * Math.hypot(u, v) * Math.sin(Math.min(excess, Math.PI / 2)) : 0;
}

/** Reparte un abanico entre metas según su tamaño (raíz del número de metas de su racimo): cada una al centro de su tramo. */
function spread(ids: string[], start: number, fan: number, tree: Tree): { id: string; angle: number; span: number }[] {
  const weights = ids.map((id) => Math.sqrt(tree.size.get(id) ?? 1));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let from = start;
  return ids.map((id, i) => {
    const span = (fan * weights[i]) / total;
    const angle = from + span / 2;
    from += span;
    return { id, angle, span };
  });
}

/**
 * El mejor lugar libre para una estrella cerca de `origin` (su meta, o tú), según los costos de arriba. Además de no
 * encimarse con nada, su trazo no puede pasar sobre otro dial ni ella quedar sobre otro trazo.
 */
function findSpot(origin: Piece, prefer: number, box: Box, placed: Piece[], links: Segment[], frame: Frame, sector: Sector, search: Search) {
  const { sx, sy } = frame;
  const label = labelBox(box);
  const halfW = frame.width / 2;
  const halfH = frame.height / 2;
  const reachScale = (frame.width + frame.height) / 4;
  // Cajas ya ubicadas con el aire mínimo incluido, para descartar rápido los lugares ocupados.
  const n = placed.length;
  const L = new Float64Array(n);
  const R = new Float64Array(n);
  const T = new Float64Array(n);
  const B = new Float64Array(n);
  placed.forEach((piece, i) => {
    L[i] = piece.x + piece.box.left - GAP_X;
    R[i] = piece.x + piece.box.right + GAP_X;
    T[i] = piece.y + piece.box.top - GAP_Y;
    B[i] = piece.y + piece.box.bottom + GAP_Y;
  });
  const dirs = Array.from({ length: search.angles }, (_, k) => {
    const turn = (2 * Math.PI * k) / search.angles;
    const angle = prefer + turn;
    return { angle, dx: sx * Math.cos(angle), dy: sy * Math.sin(angle), away: 1 + AWAY_COST * (1 - Math.cos(turn)) };
  });
  // Lo mínimo que puede sumar la atracción al centro: con eso se deja de buscar antes.
  const minPull = CENTER_PULL * reachScale * Math.min(box.right / halfW, Math.min(-box.top, box.bottom) / halfH);
  let best: { point: Point; heading: number; cost: number; defects: number } | null = null;
  let limit = SEARCH_LIMIT;
  for (let r = SEARCH_START; r <= limit; r += search.step) {
    // Ningún lugar cuesta menos que su distancia más esa atracción mínima: más lejos ya no hay nada mejor.
    if (best && r + minPull >= best.cost) break;
    for (const dir of dirs) {
      const x = origin.x + r * dir.dx;
      const y = origin.y + r * dir.dy;
      const reach = Math.max((Math.abs(x) + box.right) / halfW, (Math.abs(y) + (y < 0 ? -box.top : box.bottom)) / halfH);
      let cost = r * dir.away + CENTER_PULL * reachScale * reach;
      if (best && cost >= best.cost) continue;
      let free = true;
      for (let i = 0; i < n && free; i++) free = !(x + box.left < R[i] && L[i] < x + box.right && y + box.top < B[i] && T[i] < y + box.bottom);
      if (!free) continue;
      const point = { x, y };
      cost += outside(point, sector, frame);
      if (best && cost >= best.cost) continue;
      if (placed.some((piece) => piece !== origin && passesNear(origin, point, piece, piece.clear))) continue;
      if (links.some((link) => passesNear(link.a, link.b, point, DIAL_CLEAR))) continue;
      const link = { a: origin, b: point };
      let defects = 0;
      for (const other of links) {
        if (crosses(link, other)) {
          cost += CROSS_COST;
          defects++;
        }
        if (cuts(other.a, other.b, point, label)) {
          cost += LABEL_COST;
          defects++;
        }
      }
      for (const piece of placed) {
        if (piece !== origin && piece.label && cuts(origin, point, piece, piece.label)) {
          cost += LABEL_COST;
          defects++;
        }
      }
      if (best && cost >= best.cost) continue;
      best = { point, heading: dir.angle, cost, defects };
    }
    // Encontrado el primer lugar libre, se sigue buscando uno mejor solo hasta cierta distancia más.
    if (best && limit === SEARCH_LIMIT) limit = r + search.band;
  }
  return best ?? { point: { x: origin.x, y: origin.y + SEARCH_LIMIT * sy }, heading: Math.PI / 2, cost: Infinity, defects: 0 };
}

/**
 * Un acomodo con la primera meta de primer nivel hacia `start`. Se ubican por niveles: primero las de primer nivel
 * alrededor tuyo y luego las sub-metas de cada una a su alrededor, cada una en el mejor lugar libre. También cuenta
 * cuántos trazos quedaron cruzados o detrás de un nombre (`defects`).
 */
function pack(
  roots: string[],
  start: number,
  tree: Tree,
  frame: Frame,
  search: Search,
  blocked: readonly Piece[] = [],
): { spots: Map<string, Piece>; defects: number } {
  const center: Piece = { x: 0, y: 0, box: CENTER_BOX, clear: CENTER_CLEAR, label: null };
  const placed: Piece[] = [center, ...blocked];
  const links: Segment[] = [];
  const spots = new Map<string, Piece>();
  let defects = 0;
  const weight = (id: string) => Math.sqrt(tree.size.get(id) ?? 1);
  const firstSpan = (2 * Math.PI * weight(roots[0])) / roots.reduce((sum, id) => sum + weight(id), 0);
  let level = spread(roots, start - firstSpan / 2, 2 * Math.PI, tree).map(({ id, angle, span }) => ({
    id,
    angle,
    origin: center,
    sector: { from: angle - span / 2, to: angle + span / 2 },
  }));
  for (let depth = 1; level.length > 0; depth++) {
    const next: typeof level = [];
    for (const { id, angle, origin, sector } of level) {
      const box = tree.box.get(id) ?? starBox('');
      const spot = findSpot(origin, angle, box, placed, links, frame, sector, search);
      defects += spot.defects;
      const piece: Piece = { ...spot.point, box, clear: DIAL_CLEAR, label: labelBox(box) };
      spots.set(id, piece);
      placed.push(piece);
      links.push({ a: origin, b: piece });
      const kids = depth < MAX_DEPTH ? (tree.kids.get(id) ?? []) : [];
      if (kids.length === 0) continue;
      const fan = Math.min(FAN_MAX, FAN_PER_CHILD * kids.length);
      for (const kid of spread(kids, spot.heading - fan / 2, fan, tree)) next.push({ id: kid.id, angle: kid.angle, origin: piece, sector });
    }
    level = next;
  }
  return { spots, defects };
}

function boundsOf(spots: Map<string, Point>, tree: Tree, factor = 1): Box {
  const bounds = { ...CENTER_BOX };
  for (const [id, { x, y }] of spots) {
    const box = tree.box.get(id) ?? starBox('');
    bounds.left = Math.min(bounds.left, x * factor + box.left);
    bounds.right = Math.max(bounds.right, x * factor + box.right);
    bounds.top = Math.min(bounds.top, y * factor + box.top);
    bounds.bottom = Math.max(bounds.bottom, y * factor + box.bottom);
  }
  return bounds;
}

/** Con qué escala entra un dibujo de esas medidas en `width` × `height` (más de 1 si sobra espacio). */
export function fitRatio(bounds: Box, width: number, height: number): number {
  return Math.min(width / (bounds.right - bounds.left), height / (bounds.bottom - bounds.top));
}

/**
 * Un acomodo terminado: cuánto se abre, lo que ocupa, la cámara al entrar, cuántas estrellas quedan debajo de los
 * controles y cuántas se ven enteras al entrar (dentro de `view` y sin nada encima).
 */
type Settled = { factor: number; bounds: Box; camera: Camera; covered: number; visible: number };

/**
 * Cómo se ve un acomodo al entrar con esa cámara: qué estrellas quedan debajo de algo de `avoid` y cuántas se ven
 * enteras dentro de `view` (ambos en puntos del área libre).
 */
function inspect(
  spots: Map<string, Point>,
  tree: Tree,
  factor: number,
  camera: Camera,
  view: Box,
  avoid: readonly Box[],
): { covered: string[]; visible: number } {
  // Al entrar la escala es como mucho 1, así que las estrellas se ven achicadas con el mapa.
  const k = camera.scale;
  const covered: string[] = [];
  let visible = 0;
  for (const [id, spot] of spots) {
    const box = tree.box.get(id) ?? starBox('');
    const x = camera.x + spot.x * factor * k;
    const left = x + box.left * k;
    const right = x + box.right * k;
    const y = camera.y + spot.y * factor * k;
    const top = y + box.top * k;
    const bottom = y + box.bottom * k;
    const hit = avoid.some(
      (rect) => left < rect.right + AVOID_GAP && rect.left - AVOID_GAP < right && top < rect.bottom + AVOID_GAP && rect.top - AVOID_GAP < bottom,
    );
    if (hit) covered.push(id);
    else if (left >= view.left - 1 && right <= view.right + 1 && top >= view.top - 1 && bottom <= view.bottom + 1) visible++;
  }
  return { covered, visible };
}

/** Termina un acomodo: si sobra espacio, lo abre (sin meter estrellas debajo de los controles) y calcula la cámara. */
function settle(spots: Map<string, Point>, tree: Tree, width: number, height: number, view: Box, avoid: readonly Box[]): Settled {
  const at = (factor: number): Settled => {
    const bounds = boundsOf(spots, tree, factor);
    const camera = entryCamera(bounds, width, height, view);
    const { covered, visible } = inspect(spots, tree, factor, camera, view, avoid);
    return { factor, bounds, camera, covered: covered.length, visible };
  };
  const base = at(1);
  if (fitRatio(base.bounds, width, height) < 1) return base;
  // Las estrellas se alejan entre sí, sin crecer, hasta llenar el área.
  const fits = (option: Settled) => fitRatio(option.bounds, width, height) >= 1 && option.covered <= base.covered;
  const widest = at(EXPAND_MAX);
  if (fits(widest)) return widest;
  let best = base;
  let lo = 1;
  let hi = EXPAND_MAX;
  for (let k = 0; k < 12; k++) {
    const option = at((lo + hi) / 2);
    if (fits(option)) {
      best = option;
      lo = option.factor;
    } else hi = option.factor;
  }
  return best;
}

/**
 * Mueve a otro lugar libre las estrellas sin sub-metas que quedarían debajo de los controles con la cámara de `state`.
 * Las demás no se mueven. Devuelve null si no hay ninguna que mover.
 */
function dodge(
  spots: Map<string, Piece>,
  state: Settled,
  tree: Tree,
  parents: Map<string, string | null>,
  frame: Frame,
  view: Box,
  avoid: readonly Box[],
): Map<string, Piece> | null {
  const { covered } = inspect(spots, tree, state.factor, state.camera, view, avoid);
  const movable = covered.filter((id) => (tree.kids.get(id) ?? []).length === 0);
  if (movable.length === 0) return null;
  const center: Piece = { x: 0, y: 0, box: CENTER_BOX, clear: CENTER_CLEAR, label: null };
  const blocked = blockedBy(avoid, state);
  const next = new Map(spots);
  for (const id of movable) {
    const star = next.get(id);
    if (!star) continue;
    const parentId = parents.get(id) ?? null;
    const origin = (parentId && next.get(parentId)) || center;
    const placed: Piece[] = [center, ...blocked];
    const links: Segment[] = [];
    for (const [other, piece] of next) {
      if (other === id) continue;
      const otherParent = parents.get(other) ?? null;
      placed.push(piece);
      links.push({ a: (otherParent && next.get(otherParent)) || center, b: piece });
    }
    // Hacia el mismo lado de su meta que antes, si se puede.
    const prefer = Math.atan2((star.y - origin.y) / frame.sy, (star.x - origin.x) / frame.sx);
    const spot = findSpot(origin, prefer, star.box, placed, links, frame, ANYWHERE, FINE);
    if (spot.cost < Infinity) next.set(id, { ...star, ...spot.point });
  }
  return next;
}

/** Lo que tapan los controles, como piezas ya ubicadas del acomodo (antes de abrirse), según la cámara de `state`. */
function blockedBy(avoid: readonly Box[], state: Settled): Piece[] {
  const k = state.camera.scale * state.factor;
  return avoid.map((rect) => {
    const left = (rect.left - state.camera.x) / k;
    const right = (rect.right - state.camera.x) / k;
    const top = (rect.top - state.camera.y) / k;
    const bottom = (rect.bottom - state.camera.y) / k;
    const x = (left + right) / 2;
    const y = (top + bottom) / 2;
    // Los trazos sí pueden pasar por debajo.
    return { x, y, box: { left: left - x, right: right - x, top: top - y, bottom: bottom - y }, clear: 0, label: null };
  });
}

/**
 * Lo que rodea al área libre, en puntos desde su esquina superior izquierda. `avoid` es lo que tapan los controles: al
 * entrar no queda nada debajo. `view` es dónde una estrella todavía se ve entera (ver `viewArea`); por defecto, solo el
 * área libre.
 */
export type LayoutOptions = { avoid?: readonly Box[]; view?: Box };

/**
 * Acomoda la constelación para un área libre de `width` × `height` puntos. Prueba varias orientaciones (qué meta va
 * hacia dónde) y se queda con la que mejor entra; si da igual, con la primera meta arriba.
 */
export function layoutConstellation(
  goals: readonly ConstellationInput[],
  width: number,
  height: number,
  { avoid = [], view = { left: 0, top: 0, right: width, bottom: height } }: LayoutOptions = {},
): Constellation {
  const ids = new Set(goals.map((goal) => goal.id));
  const tree: Tree = { kids: new Map(), size: new Map(), box: new Map() };
  for (const goal of goals) {
    // Una meta cuya meta principal no está visible (archivada o borrada) va alrededor tuyo.
    const parent = goal.parent_id && ids.has(goal.parent_id) ? goal.parent_id : null;
    const list = tree.kids.get(parent);
    if (list) list.push(goal.id);
    else tree.kids.set(parent, [goal.id]);
    tree.box.set(goal.id, starBox(goal.name));
  }
  const parents = new Map<string, string | null>();
  const depths = new Map<string, number>();
  const count = (id: string, parentId: string | null, depth: number): number => {
    parents.set(id, parentId);
    depths.set(id, depth);
    const kids = depth < MAX_DEPTH ? (tree.kids.get(id) ?? []) : [];
    const total = 1 + kids.reduce((sum, kid) => sum + count(kid, id, depth + 1), 0);
    tree.size.set(id, total);
    return total;
  };
  const roots = tree.kids.get(null) ?? [];
  const total = roots.reduce((sum, id) => sum + count(id, null, 1), 0);
  if (roots.length === 0) return { nodes: [], bounds: CENTER_BOX };

  // Las distancias se miden con la forma del área libre: en vertical cuesta menos ir hacia arriba o abajo que a los
  // lados, y en horizontal, al revés. Así el dibujo toma la forma de la pantalla.
  const sx = Math.sqrt(Math.max(width, 1) / Math.max(height, 1));
  const frame: Frame = { width: width / PLAN_SCALE, height: height / PLAN_SCALE, sx, sy: 1 / sx };

  // Primero se prueban varias orientaciones a grandes rasgos (rápido) y las mejores se arman con detalle. Entre las
  // que entran (o casi igual de bien), gana la más parecida a tener la primera meta arriba. Con muchas metas se
  // prueban menos, para no tardar.
  const tries = total <= 30 ? TRIES : total <= 80 ? 4 : 1;
  const turns = Array.from({ length: tries }, (_, i) => (2 * Math.PI * i) / tries);
  const turnCost = (turn: number) => (0.004 * Math.min(turn, 2 * Math.PI - turn)) / Math.PI;
  const entryFit = (option: Settled) => Math.min(fitRatio(option.bounds, width, height), 1);
  const search = (blocked: readonly Piece[]) => {
    const finalists =
      tries <= FINALISTS
        ? turns
        : turns
            .map((turn) => {
              const { spots } = pack(roots, PREFERRED_START + turn, tree, frame, COARSE, blocked);
              return { turn, score: Math.min(fitRatio(boundsOf(spots, tree), width, height), 1) - turnCost(turn) };
            })
            .sort((a, b) => b.score - a.score)
            .slice(0, FINALISTS)
            .map(({ turn }) => turn);
    let best: { spots: Map<string, Piece>; state: Settled; score: number } | null = null;
    for (const turn of finalists) {
      const { spots: option, defects } = pack(roots, PREFERRED_START + turn, tree, frame, FINE, blocked);
      const state = settle(option, tree, width, height, view, avoid);
      // Cada estrella debajo de los controles cuenta como si el dibujo entrara bastante peor.
      const score = entryFit(state) - turnCost(turn) - 0.1 * state.covered - DEFECT_WEIGHT * defects;
      if (!best || score > best.score) best = { spots: option, state, score };
    }
    return best!;
  };

  let { spots, state } = search([]);
  // Si al entrar quedaría alguna estrella debajo de los controles, primero se arma de nuevo con ese rincón ocupado
  // (según la cámara de este acomodo) y si no alcanza, se mueve solo esa estrella.
  const better = (next: Settled, current: Settled) =>
    next.covered < current.covered && next.visible >= current.visible && next.camera.scale >= current.camera.scale - AVOID_SHRINK;
  if (state.covered > 0) {
    const retry = search(blockedBy(avoid, state));
    if (better(retry.state, state)) ({ spots, state } = retry);
  }
  for (let pass = 0; pass < AVOID_PASSES && state.covered > 0; pass++) {
    const option = dodge(spots, state, tree, parents, frame, view, avoid);
    if (!option) break;
    const next = settle(option, tree, width, height, view, avoid);
    if (!better(next, state)) break;
    spots = option;
    state = next;
  }

  const { factor } = state;
  const nodes = [...spots].map(([id, { x, y }]): StarNode => ({
    id,
    parentId: parents.get(id) ?? null,
    depth: depths.get(id) ?? 1,
    x: x * factor,
    y: y * factor,
    aura: null,
  }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    const kids = (tree.kids.get(node.id) ?? []).map((id) => byId.get(id)).filter((kid) => kid !== undefined);
    if (kids.length === 0) continue;
    // La nebulosa cubre la meta y sus sub-metas directas.
    const group = [node, ...kids];
    const x = group.reduce((sum, star) => sum + star.x, 0) / group.length;
    const y = group.reduce((sum, star) => sum + star.y, 0) / group.length;
    node.aura = { x, y, r: Math.max(...group.map((star) => Math.hypot(star.x - x, star.y - y))) + 44 };
  }
  return { nodes, bounds: state.bounds };
}

/** Nombre de la estrella central: la parte del correo antes de la @, con mayúscula. */
/**
 * Las metas que muestra el mapa: las que cuelgan de ti o de una meta que también se muestra, como en Inicio. Las
 * sub-metas de una meta archivada (o cuyo padre no llegó todavía con el sync) quedan fuera, con toda su rama.
 */
export function shownGoals<T extends { id: string; parent_id: string | null }>(goals: readonly T[]): T[] {
  const childrenOf = new Map<string, T[]>();
  for (const goal of goals) {
    if (!goal.parent_id) continue;
    const list = childrenOf.get(goal.parent_id);
    if (list) list.push(goal);
    else childrenOf.set(goal.parent_id, [goal]);
  }
  const shown = new Set<string>();
  const queue = goals.filter((goal) => !goal.parent_id);
  for (let i = 0; i < queue.length; i++) {
    const goal = queue[i];
    if (shown.has(goal.id)) continue;
    shown.add(goal.id);
    queue.push(...(childrenOf.get(goal.id) ?? []));
  }
  return goals.filter((goal) => shown.has(goal.id));
}

/** Tu avance total: el de tus metas de primer nivel, ponderado por su peso como en una meta principal. */
export function overallProgress(goals: readonly { parent_id: string | null; progress: number; weight: number }[]): number {
  return weightedProgress(goals.filter((goal) => !goal.parent_id));
}

export function centerName(email: string | null, fallback: string): string {
  const local = email?.split('@')[0]?.split(/[._+-]/)[0];
  if (!local) return fallback;
  return local.charAt(0).toUpperCase() + local.slice(1);
}

/* ------------------------------------------------------------------------------------------------------------
 * Cámara del mapa. La constelación se recorre como un mapa: arrastrar mueve, pellizcar acerca y aleja. La cámara
 * es la posición en pantalla del centro (x, y) y la escala; un punto del dibujo (px, py) se ve en x + px·scale.
 * Hasta escala 1 las estrellas se achican con el mapa (nunca se enciman); al acercar más mantienen su tamaño y solo
 * se separan, como los lugares de un mapa. Las que corren durante los gestos son worklets.
 * ---------------------------------------------------------------------------------------------------------- */

export type Camera = { x: number; y: number; scale: number };

/** Dónde se dibuja el mapa: la pantalla y lo que tapan los controles y las áreas seguras en cada borde. */
export type MapArea = { width: number; height: number; top: number; bottom: number; left: number; right: number };

/** El área libre del mapa: donde no tapan los controles, con un poco de margen. */
export function freeArea({ width, height, top, bottom, left, right }: MapArea) {
  const pad = 8;
  const x0 = left + pad;
  const y0 = top;
  const w = Math.max(width - left - right - 2 * pad, 1);
  const h = Math.max(height - top - bottom, 1);
  return { left: x0, top: y0, width: w, height: h, cx: x0 + w / 2, cy: y0 + h / 2 };
}

/**
 * Cuánto más allá del área libre una estrella todavía se ve entera: a los lados, hasta cerca del borde seguro (en
 * horizontal ahí está la isla dinámica); arriba, hasta cerca de los controles (la pantalla deja 12 puntos entre ellos
 * y el mapa); abajo, hasta cerca del borde de la pantalla.
 */
const VIEW_SLACK = { side: 4, top: 8, bottom: 8 };

/**
 * Dónde se ve entera una estrella, en puntos del área libre: el área libre y los márgenes que la rodean. Se usa cuando
 * el dibujo no entra en el área libre.
 */
export function viewArea(area: MapArea): Box {
  const free = freeArea(area);
  return {
    left: Math.min(area.left + VIEW_SLACK.side - free.left, 0),
    right: Math.max(area.width - area.right - VIEW_SLACK.side - free.left, free.width),
    top: -Math.min(VIEW_SLACK.top, area.top),
    bottom: Math.max(area.height - VIEW_SLACK.bottom - free.top, free.height),
  };
}

/** Al entrar, el mapa se aleja como mucho hasta esta escala para que entre todo: más chico ya no se lee bien. */
export const MIN_ENTRY_SCALE = 0.8;

/** Tamaño de las estrellas con una escala: crecen con el mapa hasta su tamaño real y ahí se quedan. */
export function starScale(scale: number): number {
  'worklet';
  return Math.min(Math.max(scale, 0.3), 1);
}

/**
 * Cámara al entrar: el dibujo entero centrado en el área libre, alejándose un poco si hace falta (hasta
 * MIN_ENTRY_SCALE). Si aun así no entra, ocupa también los márgenes de la pantalla (ver `viewArea`), tú quedas en la
 * parte central, y lo que no entra queda cerca del borde.
 */
export function initialCamera(bounds: Box, area: MapArea): Camera {
  const free = freeArea(area);
  const camera = entryCamera(bounds, free.width, free.height, viewArea(area));
  return { x: free.left + camera.x, y: free.top + camera.y, scale: camera.scale };
}

/**
 * La cámara al entrar en un área libre de `width` × `height`, con la posición medida desde su esquina. Si el dibujo no
 * entra, lo que sobra se reparte entre los márgenes de `view` según el lugar que hay de cada lado (arriba suele haber
 * menos que abajo).
 */
function entryCamera(bounds: Box, width: number, height: number, view: Box): Camera {
  const scale = clamp(fitRatio(bounds, width, height), MIN_ENTRY_SCALE, 1);
  const axis = (min: number, max: number, size: number, before: number, after: number) => {
    const extent = (max - min) * scale;
    if (extent <= size) return size / 2 - ((min + max) / 2) * scale;
    const share = before + after > 0 ? before / (before + after) : 0.5;
    return clamp(-(extent - size) * share - min * scale, size * 0.15, size * 0.85);
  };
  return {
    x: axis(bounds.left, bounds.right, width, -view.left, view.right - width),
    y: axis(bounds.top, bounds.bottom, height, -view.top, view.bottom - height),
    scale,
  };
}

/** Escala con la que entra entero el dibujo, para el límite al alejar. */
export function fitScale(bounds: Box, area: MapArea): number {
  const free = freeArea(area);
  return Math.max(Math.min(fitRatio(bounds, free.width, free.height), 1), 0.05);
}

/** Acerca o aleja manteniendo quieto el punto de pantalla (fx, fy), como el pellizco de un mapa. */
export function zoomAround(camera: Camera, fx: number, fy: number, scale: number): Camera {
  'worklet';
  const k = scale / camera.scale;
  return { x: fx - (fx - camera.x) * k, y: fy - (fy - camera.y) * k, scale };
}

/**
 * Límites de la cámara en un eje: el punto de la pantalla en `center` puede recorrer todo el dibujo (de `min` a `max`
 * en ese eje) y no más allá, para que nunca se pierda de vista.
 */
export function cameraBounds(center: number, min: number, max: number, scale: number): [number, number] {
  'worklet';
  return [center - max * scale, center - min * scale];
}

export function clamp(value: number, min: number, max: number): number {
  'worklet';
  return Math.min(Math.max(value, min), max);
}

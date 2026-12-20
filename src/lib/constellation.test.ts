import { describe, expect, it } from 'vitest';

import {
  type Box,
  cameraBounds,
  CENTER_BOX,
  centerName,
  overallProgress,
  shownGoals,
  fitScale,
  freeArea,
  initialCamera,
  layoutConstellation,
  type MapArea,
  MIN_ENTRY_SCALE,
  STAR_RADIUS,
  starBox,
  starScale,
  viewArea,
  zoomAround,
} from './constellation';
import { dialBox } from './dial';

/** Un árbol como el de una persona con tres metas principales, sub-metas y dos niveles más. */
const sample = [
  ['curso', null, 'Curso de inglés'],
  ['maraton', null, 'Correr un maratón'],
  ['mudanza', null, 'Mudarme de ciudad'],
  ['papeles', 'mudanza', 'Papeles'],
  ['cajas', 'mudanza', 'Preparar cajas'],
  ['plan', 'maraton', 'Plan de entrenamiento'],
  ['inscripcion', 'maraton', 'Inscripción'],
  ['pasaporte', 'papeles', 'Pasaporte'],
  ['visa', 'papeles', 'Visa de trabajo'],
  ['libros', 'curso', 'Leer libros'],
  ['clases', 'curso', 'Clases online'],
  ['examen', 'curso', 'Examen final'],
  ['largas', 'plan', 'Tiradas largas'],
  ['media', 'plan', 'Media maratón de prueba'],
].map(([id, parent_id, name]) => ({ id: id!, parent_id, name: name! }));

type Screen = { area: MapArea; zoom: { right: number; bottom: number } };

/** Un iPhone en vertical y en horizontal, con lo que tapan los controles y dónde van los botones de zoom. */
const screens: Record<string, Screen> = {
  vertical: { area: { width: 402, height: 874, top: 126, bottom: 46, left: 0, right: 0 }, zoom: { right: 20, bottom: 54 } },
  horizontal: { area: { width: 874, height: 402, top: 64, bottom: 32, left: 62, right: 62 }, zoom: { right: 62, bottom: 40 } },
};

/** Los botones de zoom (44 × 91) en puntos del área libre. */
function zoomRect(screen: Screen): Box {
  const free = freeArea(screen.area);
  const right = screen.area.width - screen.zoom.right - free.left;
  const bottom = screen.area.height - screen.zoom.bottom - free.top;
  return { left: right - 44, right, top: bottom - 91, bottom };
}

function layoutOn(screen: Screen, goals = sample, avoid: Box[] = [zoomRect(screen)]) {
  const free = freeArea(screen.area);
  return layoutConstellation(goals, free.width, free.height, { avoid, view: viewArea(screen.area) });
}

/** Cómo se ve cada estrella al entrar: su caja en puntos del área libre. */
function onScreen(screen: Screen, goals = sample, avoid?: Box[]) {
  const { nodes, bounds } = layoutOn(screen, goals, avoid);
  const free = freeArea(screen.area);
  const camera = initialCamera(bounds, screen.area);
  const k = camera.scale;
  return {
    camera,
    stars: nodes.map((node) => {
      const box = starBox(goals.find((goal) => goal.id === node.id)!.name);
      const x = camera.x - free.left + node.x * k;
      const y = camera.y - free.top + node.y * k;
      return { id: node.id, left: x + box.left * k, right: x + box.right * k, top: y + box.top * k, bottom: y + box.bottom * k };
    }),
  };
}

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

function distanceToSegment(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.min(Math.max(((c.x - a.x) * dx + (c.y - a.y) * dy) / (dx * dx + dy * dy), 0), 1);
  return Math.hypot(a.x + t * dx - c.x, a.y + t * dy - c.y);
}

describe('layoutConstellation', () => {
  it('sin metas queda solo tu orbe', () => {
    expect(layoutConstellation([], 386, 702)).toEqual({ nodes: [], bounds: CENTER_BOX });
  });

  it('las metas de primer nivel van alrededor tuyo y las sub-metas alrededor de su meta', () => {
    const { nodes } = layoutConstellation(sample, 386, 702);
    const byId = new Map(nodes.map((node) => [node.id, node]));
    expect(nodes).toHaveLength(sample.length);
    expect(byId.get('curso')).toMatchObject({ parentId: null, depth: 1 });
    expect(byId.get('papeles')).toMatchObject({ parentId: 'mudanza', depth: 2 });
    expect(byId.get('visa')).toMatchObject({ parentId: 'papeles', depth: 3 });
    // Cada meta con sub-metas tiene su nebulosa; las demás no.
    expect(byId.get('mudanza')!.aura).not.toBeNull();
    expect(byId.get('visa')!.aura).toBeNull();
  });

  it('las metas sueltas van alrededor tuyo, junto a las principales', () => {
    const { nodes } = layoutConstellation(
      [
        { id: 'mudanza', parent_id: null, name: 'Mudanza' },
        { id: 'papeles', parent_id: 'mudanza', name: 'Papeles' },
        { id: 'leer', parent_id: null, name: 'Leer' },
      ],
      386,
      702,
    );
    expect(nodes.find((node) => node.id === 'leer')).toMatchObject({ parentId: null, depth: 1 });
  });

  it('una sub-meta cuya meta principal no está va alrededor tuyo', () => {
    const [node] = layoutConstellation([{ id: 'hija', parent_id: 'archivada', name: 'Hija' }], 386, 702).nodes;
    expect(node).toMatchObject({ parentId: null, depth: 1 });
  });

  it('un ciclo en los datos no deja nodos ni se cuelga', () => {
    const { nodes } = layoutConstellation(
      [
        { id: 'x', parent_id: 'y', name: 'X' },
        { id: 'y', parent_id: 'x', name: 'Y' },
      ],
      386,
      702,
    );
    expect(nodes).toEqual([]);
  });

  for (const [name, screen] of Object.entries(screens)) {
    it(`en ${name} ninguna estrella ni nombre se enciman, ni con tu orbe`, () => {
      const { nodes } = layoutOn(screen);
      const boxes = nodes.map((node) => {
        const box = starBox(sample.find((goal) => goal.id === node.id)!.name);
        return { left: node.x + box.left, right: node.x + box.right, top: node.y + box.top, bottom: node.y + box.bottom };
      });
      for (let i = 0; i < boxes.length; i++) {
        expect(overlaps(boxes[i], CENTER_BOX)).toBe(false);
        for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i], boxes[j])).toBe(false);
      }
    });

    it(`en ${name} ningún trazo pasa por encima de otro dial`, () => {
      const { nodes } = layoutOn(screen);
      const byId = new Map(nodes.map((node) => [node.id, node]));
      for (const node of nodes) {
        const from = node.parentId ? byId.get(node.parentId)! : { x: 0, y: 0 };
        for (const other of nodes) {
          if (other.id === node.id || other.id === node.parentId) continue;
          expect(distanceToSegment(from, node, other)).toBeGreaterThanOrEqual(dialBox(STAR_RADIUS) / 2);
        }
      }
    });

    it(`en ${name} al entrar se ven todas las metas, enteras y sin nada encima`, () => {
      const { camera, stars } = onScreen(screen);
      const view = viewArea(screen.area);
      expect(camera.scale).toBeGreaterThanOrEqual(MIN_ENTRY_SCALE);
      for (const star of stars) {
        expect(star.left).toBeGreaterThanOrEqual(view.left - 1);
        expect(star.right).toBeLessThanOrEqual(view.right + 1);
        expect(star.top).toBeGreaterThanOrEqual(view.top - 1);
        expect(star.bottom).toBeLessThanOrEqual(view.bottom + 1);
        expect(overlaps(star, zoomRect(screen))).toBe(false);
      }
    });
  }

  it('toma la forma de la pantalla: más alto en vertical y más ancho en horizontal', () => {
    const tall = layoutOn(screens.vertical).bounds;
    const wide = layoutOn(screens.horizontal).bounds;
    expect(tall.bottom - tall.top).toBeGreaterThan(tall.right - tall.left);
    expect(wide.right - wide.left).toBeGreaterThan(wide.bottom - wide.top);
  });

  it('sin esquivar los botones de zoom, en horizontal una estrella quedaría debajo', () => {
    // Muestra que la prueba de arriba depende de esquivarlos.
    const { stars } = onScreen(screens.horizontal, sample, []);
    expect(stars.some((star) => overlaps(star, zoomRect(screens.horizontal)))).toBe(true);
  });

  it('con pocas metas el dibujo se ve a tamaño real', () => {
    const goals = [
      { id: 'a', parent_id: null, name: 'Ahorrar' },
      { id: 'b', parent_id: null, name: 'Correr' },
    ];
    expect(onScreen(screens.vertical, goals).camera.scale).toBe(1);
  });
});

describe('cámara', () => {
  const area = screens.vertical.area;
  const free = freeArea(area);

  it('el área libre deja fuera los controles y un margen a los lados', () => {
    expect(free).toEqual({ left: 8, top: 126, width: 386, height: 702, cx: 8 + 193, cy: 126 + 351 });
  });

  it('si el dibujo entra, se ve entero, centrado y a tamaño real', () => {
    const camera = initialCamera({ left: -100, right: 100, top: -50, bottom: 50 }, area);
    expect(camera).toEqual({ x: free.cx, y: free.cy, scale: 1 });
  });

  it('fuera del área libre, una estrella se ve entera hasta cerca de los controles y los bordes', () => {
    expect(viewArea(area)).toEqual({ left: -4, right: free.width + 4, top: -8, bottom: 874 - 8 - 126 });
    expect(viewArea(screens.horizontal.area)).toEqual({ left: -4, right: 734 + 4, top: -8, bottom: 402 - 8 - 64 });
  });

  it('si no entra ni alejándose, lo que sobra va a los márgenes según el lugar que hay en cada uno', () => {
    const horizontal = screens.horizontal.area;
    const bounds = { left: -100, right: 100, top: -200, bottom: 200 };
    const camera = initialCamera(bounds, horizontal);
    expect(camera.scale).toBe(MIN_ENTRY_SCALE);
    // Mide 320 de alto en 306: los 14 que sobran se reparten 8 a 24, como el lugar que hay arriba y abajo.
    expect(camera.y + bounds.top * camera.scale).toBeCloseTo(64 - 3.5);
    expect(camera.y + bounds.bottom * camera.scale).toBeCloseTo(64 + 306 + 10.5);
  });

  it('si no entra, se aleja hasta un límite y tú quedas en la parte central', () => {
    const camera = initialCamera({ left: -2000, right: 100, top: -50, bottom: 50 }, area);
    expect(camera.scale).toBe(MIN_ENTRY_SCALE);
    expect(camera.x).toBeLessThanOrEqual(free.left + free.width * 0.85);
    expect(camera.x).toBeGreaterThanOrEqual(free.left + free.width * 0.15);
  });

  it('el límite al alejar deja ver todo el dibujo y no pasa de 1', () => {
    expect(fitScale({ left: -386, right: 386, top: -100, bottom: 100 }, area)).toBeCloseTo(0.5);
    expect(fitScale({ left: -10, right: 10, top: -10, bottom: 10 }, area)).toBe(1);
  });

  it('las estrellas se achican al alejar, pero no crecen al acercar', () => {
    expect(starScale(0.5)).toBe(0.5);
    expect(starScale(2)).toBe(1);
    expect(starScale(0.1)).toBe(0.3);
  });

  it('el zoom deja quieto el punto pellizcado', () => {
    const camera = { x: 200, y: 400, scale: 1 };
    const next = zoomAround(camera, 300, 500, 2);
    // El punto del dibujo bajo (300, 500) era (100, 100); después del zoom sigue ahí.
    expect(next.x + 100 * next.scale).toBeCloseTo(300);
    expect(next.y + 100 * next.scale).toBeCloseTo(500);
  });

  it('la cámara no deja perder el dibujo de vista', () => {
    // El centro del área libre puede recorrer el dibujo de un borde (−300) al otro (100), y no más.
    expect(cameraBounds(200, -300, 100, 0.5)).toEqual([150, 350]);
  });
});

describe('centerName', () => {
  it('usa el correo o el texto por defecto', () => {
    expect(centerName('carlosh.mitma@example.com', 'Tú')).toBe('Carlosh');
    expect(centerName(null, 'Tú')).toBe('Tú');
  });
});

describe('shownGoals', () => {
  const g = (id: string, parent_id: string | null) => ({ id, parent_id });

  it('deja fuera la rama de una meta archivada (su padre no está entre las activas)', () => {
    const goals = [g('a', null), g('a1', 'a'), g('x1', 'archivada'), g('x2', 'x1'), g('b', null)];
    expect(shownGoals(goals).map((goal) => goal.id)).toEqual(['a', 'a1', 'b']);
  });

  it('un ciclo sin raíz no aparece', () => {
    expect(shownGoals([g('p', 'q'), g('q', 'p')])).toEqual([]);
  });
});

describe('overallProgress', () => {
  it('pondera las metas de primer nivel por su peso e ignora las sub-metas', () => {
    const goals = [
      { parent_id: null, progress: 1, weight: 3 },
      { parent_id: null, progress: 0, weight: 1 },
      { parent_id: 'x', progress: 0, weight: 100 },
    ];
    expect(overallProgress(goals)).toBeCloseTo(0.75);
  });

  it('sin metas es 0', () => {
    expect(overallProgress([])).toBe(0);
  });
});

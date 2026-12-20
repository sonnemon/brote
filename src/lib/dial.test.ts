import { describe, expect, it } from 'vitest';

import { arcPath, DIAL_SEGMENTS, dialBox, dialStroke, segmentAngles, segmentFill, segmentTurn } from './dial';

describe('segmentFill', () => {
  it('llena los segmentos por partes, de 1 en 1%', () => {
    const fills = Array.from({ length: DIAL_SEGMENTS }, (_, i) => segmentFill(0.37, i));
    expect(fills.slice(0, 3)).toEqual([1, 1, 1]);
    expect(fills[3]).toBeCloseTo(0.7);
    expect(fills.slice(4)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('acota avances fuera de rango', () => {
    expect(segmentFill(-0.2, 0)).toBe(0);
    expect(segmentFill(1.4, DIAL_SEGMENTS - 1)).toBe(1);
  });
});

describe('segmentTurn', () => {
  it('al subir, llena en orden desde el primer segmento que cambia', () => {
    expect(segmentTurn(0.37, 0.55, 2)).toBeNull();
    expect(segmentTurn(0.37, 0.55, 3)).toBe(0);
    expect(segmentTurn(0.37, 0.55, 4)).toBe(1);
    expect(segmentTurn(0.37, 0.55, 5)).toBe(2);
    expect(segmentTurn(0.37, 0.55, 6)).toBeNull();
  });

  it('al bajar, vacía al revés', () => {
    expect(segmentTurn(0.55, 0.37, 5)).toBe(0);
    expect(segmentTurn(0.55, 0.37, 4)).toBe(1);
    expect(segmentTurn(0.55, 0.37, 3)).toBe(2);
    expect(segmentTurn(0.55, 0.37, 2)).toBeNull();
  });

  it('al encenderse desde cero, cada segmento espera su turno', () => {
    expect([0, 1, 2, 3].map((i) => segmentTurn(0, 0.4, i))).toEqual([0, 1, 2, 3]);
    expect(segmentTurn(0, 0.4, 4)).toBeNull();
  });
});

describe('segmentAngles', () => {
  it('reparte la vuelta en segmentos iguales que empiezan arriba, con huecos entre ellos', () => {
    const arcs = segmentAngles(27);
    expect(arcs).toHaveLength(DIAL_SEGMENTS);
    const span = (2 * Math.PI) / DIAL_SEGMENTS;
    const gap = span - (arcs[0].end - arcs[0].start);
    expect(gap).toBeGreaterThan(0);
    expect(arcs[0].start).toBeCloseTo(-Math.PI / 2 + gap / 2);
    expect(arcs[1].start - arcs[0].start).toBeCloseTo(span);
    // El hueco visible (sin las puntas redondeadas) es el 7% del radio.
    expect(gap * 27 - dialStroke(27)).toBeCloseTo(0.07 * 27);
  });
});

describe('dialBox y arcPath', () => {
  it('el cuadro contiene el anillo con su grosor', () => {
    expect(dialBox(27)).toBeGreaterThanOrEqual(2 * 27 + dialStroke(27));
  });

  it('marca el arco grande solo si pasa de media vuelta', () => {
    expect(arcPath(0, 0, 10, 0, Math.PI / 2)).toBe('M10.00 0.00A10 10 0 0 1 0.00 10.00');
    expect(arcPath(0, 0, 10, 0, Math.PI * 1.5)).toContain('A10 10 0 1 1');
  });
});

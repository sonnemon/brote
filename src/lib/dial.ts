/**
 * Geometría del dial de una meta en la constelación: un anillo de segmentos que se llena por partes, de 1 en 1%,
 * alrededor del ícono de la meta.
 */

/** Segmentos del anillo: cada uno vale 10% y se llena por partes. */
export const DIAL_SEGMENTS = 10;

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

/** Grosor del anillo según su radio. */
export function dialStroke(radius: number): number {
  return radius * 0.124;
}

/** Lado del cuadro que contiene el anillo completo, con su grosor. */
export function dialBox(radius: number): number {
  return Math.ceil(2 * (radius + dialStroke(radius)));
}

/** Cuánto está lleno (de 0 a 1) el segmento `index` con un avance de 0 a 1. */
export function segmentFill(progress: number, index: number, segments = DIAL_SEGMENTS): number {
  return clamp01(clamp01(progress) * segments - index);
}

/**
 * Ángulos de cada segmento en radianes (0 a la derecha, en sentido horario), empezando arriba. El hueco visible
 * entre segmentos es el 7% del radio, más lo que ocupan las puntas redondeadas.
 */
export function segmentAngles(radius: number, segments = DIAL_SEGMENTS): { start: number; end: number }[] {
  const span = (2 * Math.PI) / segments;
  const gap = (0.07 * radius + dialStroke(radius)) / radius;
  return Array.from({ length: segments }, (_, index) => {
    const start = -Math.PI / 2 + index * span + gap / 2;
    return { start, end: start + span - gap };
  });
}

/**
 * Turno del segmento `index` cuando el avance pasa de `from` a `to`, para que cada uno tenga su propia transición:
 * al subir se llenan en orden y al bajar se vacían al revés. Devuelve null si el segmento no cambia.
 */
export function segmentTurn(from: number, to: number, index: number, segments = DIAL_SEGMENTS): number | null {
  if (Math.abs(segmentFill(to, index, segments) - segmentFill(from, index, segments)) < 0.0005) return null;
  return to > from ? index - Math.floor(clamp01(from) * segments) : Math.ceil(clamp01(from) * segments) - 1 - index;
}

/** Trazo SVG de un arco en sentido horario entre dos ángulos. */
export function arcPath(cx: number, cy: number, radius: number, start: number, end: number): string {
  const point = (angle: number) => `${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`;
  const large = end - start > Math.PI ? 1 : 0;
  return `M${point(start)}A${radius} ${radius} 0 ${large} 1 ${point(end)}`;
}

/** Destello de cuatro puntas centrado en (x, y). */
export function sparklePath(x: number, y: number, size: number): string {
  const q = size * 0.24;
  return `M${x} ${y - size}L${x + q} ${y - q}L${x + size} ${y}L${x + q} ${y + q}L${x} ${y + size}L${x - q} ${y + q}L${x - size} ${y}L${x - q} ${y - q}Z`;
}

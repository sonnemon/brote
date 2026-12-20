import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused } from 'expo-router';
import { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedProps,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Line, RadialGradient, Stop } from 'react-native-svg';
import { scheduleOnUI } from 'react-native-worklets';

import { T } from '@/components/T';
import type { GoalView } from '@/db/store';
import {
  type Box,
  cameraBounds,
  clamp,
  type Constellation,
  fitScale,
  freeArea,
  initialCamera,
  LABEL_MAX_WIDTH,
  layoutConstellation,
  type MapArea,
  overallProgress,
  STAR_RADIUS,
  type StarNode,
  starScale,
  viewArea,
  zoomAround,
} from '@/lib/constellation';
import { DIAL_SEGMENTS, dialBox, dialStroke } from '@/lib/dial';
import { formatPercent } from '@/lib/format';
import { alpha, colors, spectrum } from '@/theme/tokens';

import { DialRing, SegmentedDial } from './SegmentedDial';
import { ZOOM_CONTROLS_SIZE, ZoomControls } from './ZoomControls';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedLine = Animated.createAnimatedComponent(Line);

const LABEL_WIDTH = LABEL_MAX_WIDTH;
const DIAL_BOX = dialBox(STAR_RADIUS);
/** Radio del anillo de tu orbe: con su grosor ocupa 94 puntos, lo mismo que el acomodo te reserva (CENTER_BOX). */
const CENTER_RING = 41.5;
const CENTER_SIZE = dialBox(CENTER_RING);
/** El fondo del anillo de tu orbe: tapa las líneas del mapa, como en los diales de las metas. */
const CENTER_BACK = 2 * (CENTER_RING + dialStroke(CENTER_RING) / 2);
/** Tu orbe, dentro del bisel del anillo. */
const ORB = 60;
/** Cuánto tardan los colores del anillo de tu orbe en dar una vuelta completa. */
const COLOR_TURN = 20000;
const ZOOM_DURATION = 320;
/** Cuánto acerca o aleja cada toque de los botones de zoom. */
const ZOOM_STEP = 1.6;
const MAX_SCALE = 3;
/** Al abrir el mapa los diales se encienden en cascada: primero las metas de primer nivel y luego sus sub-metas. */
const APPEAR_DELAY = 150;
const RING_DELAY = 180;
/** Al girar el teléfono (o cambiar las metas) cada estrella se desliza a su nuevo lugar en este tiempo. */
const MOVE_DURATION = 650;
/** Al alejar, los nombres se desvanecen entre estas escalas: antes los de las sub-metas que los de primer nivel. */
const LABEL_FADE_ROOT: [number, number] = [0.45, 0.55];
const LABEL_FADE_SUB: [number, number] = [0.58, 0.68];

/** Cámara compartida por todas las piezas: posición en pantalla de tu centro y escala. */
type Cam = { x: SharedValue<number>; y: SharedValue<number>; scale: SharedValue<number> };

/** Dónde está una estrella en el dibujo, y el centro y radio de su nebulosa (0 si no tiene). */
type Spot = { x: number; y: number; ax: number; ay: number; ar: number };
type Spots = Record<string, Spot>;
/** Las estrellas van de un acomodo (`from`) al otro (`to`) según `progress`, de 0 a 1. */
type Moves = { from: SharedValue<Spots>; to: SharedValue<Spots>; progress: SharedValue<number> };

const ORIGIN: Spot = { x: 0, y: 0, ax: 0, ay: 0, ar: 0 };

type Props = {
  goals: GoalView[];
  centerName: string;
  width: number;
  height: number;
  /** Lo que tapan los controles y las áreas seguras en cada borde: el dibujo se acomoda en el resto. */
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** Desplazamiento del fondo, para el efecto de profundidad al arrastrar. */
  drift?: { x: SharedValue<number>; y: SharedValue<number> };
  /** Dónde van los botones de acercar y alejar, medido desde la esquina inferior derecha. Sin esto no se muestran. */
  zoomControls?: { right: number; bottom: number };
};

/** Los últimos acomodos calculados: al girar el teléfono de ida y vuelta no se vuelven a calcular. */
const recent = new Map<string, Constellation>();
const RECENT_MAX = 4;

/** El acomodo de unas metas (`shape`: id, meta principal y nombre de cada una) para un área libre. */
function layoutFor(shape: string, width: number, height: number, avoid: Box[], view: Box): Constellation {
  const key = JSON.stringify([shape, width, height, avoid, view]);
  const known = recent.get(key);
  if (known) return known;
  const goals = (JSON.parse(shape) as [string, string | null, string][]).map(([id, parent_id, name]) => ({ id, parent_id, name }));
  const layout = layoutConstellation(goals, width, height, { avoid, view });
  recent.set(key, layout);
  // Se olvida el más viejo.
  if (recent.size > RECENT_MAX) recent.delete(recent.keys().next().value ?? key);
  return layout;
}

function spotsOf({ nodes }: Constellation): Spots {
  const spots: Spots = {};
  for (const node of nodes) {
    spots[node.id] = { x: node.x, y: node.y, ax: node.aura?.x ?? node.x, ay: node.aura?.y ?? node.y, ar: node.aura?.r ?? 0 };
  }
  return spots;
}

function mixSpot(a: Spot, b: Spot, t: number): Spot {
  'worklet';
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    ax: a.ax + (b.ax - a.ax) * t,
    ay: a.ay + (b.ay - a.ay) * t,
    ar: a.ar + (b.ar - a.ar) * t,
  };
}

/**
 * Dónde se ve ahora una estrella: entre su lugar anterior y el nuevo. Una estrella recién agregada aparece directo en
 * su lugar (`own`, el del acomodo actual).
 */
function spotNow(moves: Moves, id: string, own: Spot): Spot {
  'worklet';
  const to = moves.to.get()[id];
  if (!to) return own;
  return mixSpot(moves.from.get()[id] ?? to, to, moves.progress.get());
}

/**
 * La constelación como un mapa: tú en el centro y tus metas en racimos alrededor. Al entrar se ve todo lo que entra
 * legible (el mapa se aleja un poco si hace falta); al girar el teléfono se acomoda de nuevo para la otra forma de la
 * pantalla y cada estrella se desliza a su nuevo lugar. Se arrastra con un dedo (con inercia), se pellizca para acercar
 * o alejar alrededor de los dedos, el doble toque acerca (o vuelve a la vista inicial si ya está muy cerca) y también
 * hay botones para acercar y alejar. Al alejar, las estrellas se achican con el mapa y sus nombres se esconden.
 */
export function ConstellationMap({ goals, centerName, width, height, top, bottom, left, right, drift, zoomControls }: Props) {
  const area: MapArea = useMemo(() => ({ width, height, top, bottom, left, right }), [width, height, top, bottom, left, right]);
  const free = useMemo(() => freeArea(area), [area]);
  // Si el dibujo no entra en el área libre, también usa los márgenes que la rodean.
  const view = useMemo(() => viewArea(area), [area]);
  const byId = useMemo(() => new Map(goals.map((goal) => [goal.id, goal])), [goals]);

  // Los botones de zoom tapan un rincón del área libre (sus bordes derecho e inferior, medidos desde la esquina del
  // área libre): el acomodo evita dejar estrellas debajo.
  const controlsRight = zoomControls ? width - zoomControls.right - free.left : null;
  const controlsBottom = zoomControls ? height - zoomControls.bottom - free.top : null;

  // El acomodo solo depende de qué metas hay, de quién cuelga cada una y de sus nombres (y del espacio): no se
  // recalcula cuando cambia el avance.
  const shape = JSON.stringify(goals.map((goal) => [goal.id, goal.parent_id, goal.name]));
  const layout = useMemo(() => {
    const avoid =
      controlsRight === null || controlsBottom === null
        ? []
        : [
            {
              left: controlsRight - ZOOM_CONTROLS_SIZE.width,
              right: controlsRight,
              top: controlsBottom - ZOOM_CONTROLS_SIZE.height,
              bottom: controlsBottom,
            },
          ];
    return layoutFor(shape, free.width, free.height, avoid, view);
  }, [shape, free.width, free.height, controlsRight, controlsBottom, view]);
  const { nodes, bounds } = layout;
  const spots = useMemo(() => spotsOf(layout), [layout]);

  const initial = useMemo(() => initialCamera(bounds, area), [bounds, area]);
  // Al alejar se ve el dibujo entero, un poco más allá de cómo se ve al entrar.
  const minScale = Math.max(Math.min(fitScale(bounds, area) * 0.92, initial.scale * 0.9), 0.3);
  const maxScale = MAX_SCALE;
  const { cx, cy } = free;

  const x = useSharedValue(initial.x);
  const y = useSharedValue(initial.y);
  const scale = useSharedValue(initial.scale);
  const cam: Cam = { x, y, scale };

  const from = useSharedValue(spots);
  const to = useSharedValue(spots);
  const progress = useSharedValue(1);
  const moves: Moves = { from, to, progress };

  // Con un acomodo nuevo (al girar el teléfono o cambiar las metas), cada estrella sale de donde se ve en ese momento,
  // aunque estuviera a mitad de camino, hacia su nuevo lugar. Todo en el hilo de la interfaz, para que sea un solo paso.
  const shownSpots = useRef(spots);
  useEffect(() => {
    if (shownSpots.current === spots) return;
    shownSpots.current = spots;
    scheduleOnUI((next: Spots) => {
      'worklet';
      const before = from.get();
      const after = to.get();
      const t = progress.get();
      const current: Spots = {};
      for (const id of Object.keys(next)) {
        const target = after[id];
        current[id] = target ? mixSpot(before[id] ?? target, target, t) : next[id];
      }
      from.set(current);
      to.set(next);
      progress.set(0);
      progress.set(withTiming(1, { duration: MOVE_DURATION, easing: Easing.inOut(Easing.cubic) }));
    }, spots);
  }, [spots, from, to, progress]);

  // Y la cámara pasa a la vista inicial del nuevo acomodo, al mismo ritmo que las estrellas. Si giró la pantalla, tú
  // quedas de una vez en tu nuevo lugar (el anterior ya no tiene sentido con la pantalla girada) y las estrellas se
  // reacomodan a tu alrededor mientras el mapa se acerca o aleja a la nueva escala.
  const shownCamera = useRef({ camera: initial, width, height });
  useEffect(() => {
    const before = shownCamera.current;
    const { camera } = before;
    if (camera.x === initial.x && camera.y === initial.y && camera.scale === initial.scale) return;
    shownCamera.current = { camera: initial, width, height };
    const timing = { duration: MOVE_DURATION, easing: Easing.inOut(Easing.cubic) };
    if (before.width !== width || before.height !== height) {
      cancelAnimation(x);
      cancelAnimation(y);
      x.set(initial.x);
      y.set(initial.y);
    } else {
      x.set(withTiming(initial.x, timing));
      y.set(withTiming(initial.y, timing));
    }
    scale.set(withTiming(initial.scale, timing));
  }, [initial, width, height, x, y, scale]);

  const keepInBounds = () => {
    'worklet';
    const [x0, x1] = cameraBounds(cx, bounds.left, bounds.right, scale.value);
    const [y0, y1] = cameraBounds(cy, bounds.top, bounds.bottom, scale.value);
    x.set(clamp(x.value, x0, x1));
    y.set(clamp(y.value, y0, y1));
  };

  // El fondo acompaña un poco a la cámara para dar profundidad, también durante la inercia y el zoom con botones.
  useAnimatedReaction(
    () => ({ px: x.value, py: y.value }),
    ({ px, py }) => {
      if (!drift) return;
      drift.x.set(clamp((px - initial.x) * 0.06, -36, 36));
      drift.y.set(clamp((py - initial.y) * 0.06, -36, 36));
    },
  );

  /** Acerca o aleja con animación manteniendo quieto el punto de pantalla (fx, fy), sin salir de los límites. */
  const animateZoom = (target: number, fx: number, fy: number) => {
    'worklet';
    const moved = zoomAround({ x: x.value, y: y.value, scale: scale.value }, fx, fy, target);
    const [x0, x1] = cameraBounds(cx, bounds.left, bounds.right, target);
    const [y0, y1] = cameraBounds(cy, bounds.top, bounds.bottom, target);
    const timing = { duration: ZOOM_DURATION, easing: Easing.out(Easing.cubic) };
    x.set(withTiming(clamp(moved.x, x0, x1), timing));
    y.set(withTiming(clamp(moved.y, y0, y1), timing));
    scale.set(withTiming(target, timing));
  };

  /** Botones de zoom: acercan o alejan hacia el centro del área libre, con la misma animación que el doble toque. */
  const zoomBy = (factor: number) => {
    const current = scale.get();
    const target = clamp(current * factor, minScale, maxScale);
    if (Math.abs(target - current) < 0.001) return;
    animateZoom(target, cx, cy);
  };

  const pinch = usePinchGesture({
    onBegin: () => {
      'worklet';
      cancelAnimation(x);
      cancelAnimation(y);
      cancelAnimation(scale);
    },
    onUpdate: (event) => {
      'worklet';
      const next = clamp(scale.value * event.scaleChange, minScale, maxScale);
      const moved = zoomAround({ x: x.value, y: y.value, scale: scale.value }, event.focalX, event.focalY, next);
      x.set(moved.x);
      y.set(moved.y);
      scale.set(next);
      keepInBounds();
    },
  });

  const pan = usePanGesture({
    onBegin: () => {
      'worklet';
      cancelAnimation(x);
      cancelAnimation(y);
    },
    onUpdate: (event) => {
      'worklet';
      x.set(x.get() + event.changeX);
      y.set(y.get() + event.changeY);
      keepInBounds();
    },
    onDeactivate: (event) => {
      'worklet';
      // Inercia como en un mapa: el lienzo sigue deslizándose y frena solo, sin salir de los límites.
      x.set(withDecay({ velocity: event.velocityX, deceleration: 0.996, clamp: cameraBounds(cx, bounds.left, bounds.right, scale.value) }));
      y.set(withDecay({ velocity: event.velocityY, deceleration: 0.996, clamp: cameraBounds(cy, bounds.top, bounds.bottom, scale.value) }));
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: (event) => {
      'worklet';
      if (scale.value >= maxScale * 0.6) {
        const timing = { duration: ZOOM_DURATION, easing: Easing.out(Easing.cubic) };
        x.set(withTiming(initial.x, timing));
        y.set(withTiming(initial.y, timing));
        scale.set(withTiming(initial.scale, timing));
        return;
      }
      animateZoom(Math.min(scale.value * 2, maxScale), event.x, event.y);
    },
  });

  const gesture = useSimultaneousGestures(pinch, pan, doubleTap);

  const overall = useMemo(() => overallProgress(goals), [goals]);
  const withAura = nodes.filter((node) => node.aura);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <GestureDetector gesture={gesture}>
        <View style={StyleSheet.absoluteFill} collapsable={false}>
          <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
            <Defs>
              {withAura.map((node) => {
                const color = byId.get(node.id)?.color ?? colors.lilac;
                return (
                  <RadialGradient key={node.id} id={`aura-${node.id}`} cx="50%" cy="50%" r="50%">
                    <Stop offset="0" stopColor={color} stopOpacity={0.3} />
                    <Stop offset="0.55" stopColor={color} stopOpacity={0.09} />
                    <Stop offset="1" stopColor={color} stopOpacity={0} />
                  </RadialGradient>
                );
              })}
            </Defs>

            {/* Una nebulosa de su color detrás de cada meta con sub-metas: cada racimo se lee como su propia constelación. */}
            {withAura.map((node) => (
              <Aura key={node.id} cam={cam} moves={moves} id={node.id} own={spots[node.id]} />
            ))}

            {nodes.map((node) => {
              const goal = byId.get(node.id);
              return (
                <Link
                  key={node.id}
                  cam={cam}
                  moves={moves}
                  id={node.id}
                  parentId={node.parentId}
                  own={spots[node.id]}
                  parentOwn={node.parentId ? (spots[node.parentId] ?? ORIGIN) : ORIGIN}
                  color={goal?.color ?? colors.lilac}
                  progress={goal?.progress ?? 0}
                  depth={node.depth}
                />
              );
            })}
          </Svg>

          {nodes.map((node) => {
            const goal = byId.get(node.id);
            return goal ? <Star key={node.id} cam={cam} moves={moves} node={node} own={spots[node.id]} goal={goal} /> : null;
          })}

          <Center cam={cam} name={centerName} progress={overall} />
        </View>
      </GestureDetector>
      {/* Fuera del detector de gestos: dos toques rápidos al botón no deben contar como doble toque del mapa. */}
      {zoomControls && (
        <View style={[styles.zoom, { right: zoomControls.right, bottom: zoomControls.bottom }]}>
          <ZoomControls
            scale={scale}
            minScale={minScale}
            maxScale={maxScale}
            onZoomIn={() => zoomBy(ZOOM_STEP)}
            onZoomOut={() => zoomBy(1 / ZOOM_STEP)}
          />
        </View>
      )}
    </View>
  );
}

function Aura({ cam, moves, id, own }: { cam: Cam; moves: Moves; id: string; own: Spot }) {
  const props = useAnimatedProps(() => {
    const spot = spotNow(moves, id, own);
    return {
      cx: cam.x.value + spot.ax * cam.scale.value,
      cy: cam.y.value + spot.ay * cam.scale.value,
      r: spot.ar * cam.scale.value,
    };
  });
  return <AnimatedCircle animatedProps={props} fill={`url(#aura-${id})`} />;
}

/** Trazo de una meta a su meta principal (o a ti). Más visible cuanto más avance; punteado si aún no empezó. */
function Link({
  cam,
  moves,
  id,
  parentId,
  own,
  parentOwn,
  color,
  progress,
  depth,
}: {
  cam: Cam;
  moves: Moves;
  id: string;
  parentId: string | null;
  own: Spot;
  parentOwn: Spot;
  color: string;
  progress: number;
  depth: number;
}) {
  const props = useAnimatedProps(() => {
    const end = spotNow(moves, id, own);
    const start = parentId ? spotNow(moves, parentId, parentOwn) : ORIGIN;
    return {
      x1: cam.x.value + start.x * cam.scale.value,
      y1: cam.y.value + start.y * cam.scale.value,
      x2: cam.x.value + end.x * cam.scale.value,
      y2: cam.y.value + end.y * cam.scale.value,
    };
  });
  return (
    <AnimatedLine
      animatedProps={props}
      stroke={color}
      strokeOpacity={0.25 + 0.45 * progress}
      strokeWidth={depth === 1 ? 1.6 : 1.1}
      strokeDasharray={progress === 0 ? '3 6' : undefined}
      strokeLinecap="round"
    />
  );
}

/**
 * Una meta: su dial de segmentos con el ícono al centro y, debajo, su nombre. Al alejar se achica con el mapa y su
 * nombre se esconde (antes en las sub-metas que en las de primer nivel).
 */
function Star({ cam, moves, node, own, goal }: { cam: Cam; moves: Moves; node: StarNode; own: Spot; goal: GoalView }) {
  const fade = node.depth === 1 ? LABEL_FADE_ROOT : LABEL_FADE_SUB;

  const position = useAnimatedStyle(() => {
    const spot = spotNow(moves, node.id, own);
    return {
      transform: [
        { translateX: cam.x.value + spot.x * cam.scale.value - LABEL_WIDTH / 2 },
        { translateY: cam.y.value + spot.y * cam.scale.value - DIAL_BOX / 2 },
        { scale: starScale(cam.scale.value) },
      ],
    };
  });
  const label = useAnimatedStyle(() => ({
    opacity: interpolate(cam.scale.value, fade, [0, 1], Extrapolation.CLAMP),
  }));

  return (
    <Animated.View pointerEvents="none" style={[styles.star, { transformOrigin: [LABEL_WIDTH / 2, DIAL_BOX / 2, 0] }, position]}>
      <SegmentedDial
        id={`dial-${node.id}`}
        radius={STAR_RADIUS}
        color={goal.color}
        icon={goal.icon}
        progress={goal.progress}
        appearDelay={APPEAR_DELAY + node.depth * RING_DELAY}
      />
      <Animated.View style={[styles.label, label]}>
        <T size={12} weight={600} numberOfLines={1} style={styles.labelText}>
          {goal.name}
        </T>
      </Animated.View>
    </Animated.View>
  );
}

/**
 * Tú, en el centro: tu orbe con tu nombre dentro de un dial como el de las metas, con el bisel de reloj y el anillo de
 * segmentos que muestra tu avance total. Cada segmento tiene su color y los colores giran despacio alrededor del anillo,
 * así se ven todos aunque el anillo no esté lleno.
 */
function Center({ cam, name, progress }: { cam: Cam; name: string; progress: number }) {
  // El tab sigue montado al volver a Inicio: el halo y los colores solo se mueven mientras la constelación se ve.
  const focused = useIsFocused();
  const breath = useSharedValue(0);
  const flow = useSharedValue(0);

  useEffect(() => {
    if (!focused) return;
    scheduleOnUI(() => {
      'worklet';
      // Los colores siguen desde donde quedaron. Cada vuelta va de `from` a `from + DIAL_SEGMENTS`, que pintan lo
      // mismo: el salto al empezar la siguiente no se ve.
      const from = flow.get() % DIAL_SEGMENTS;
      flow.set(from);
      flow.set(withRepeat(withTiming(from + DIAL_SEGMENTS, { duration: COLOR_TURN, easing: Easing.linear }), -1, false));
      breath.set(withRepeat(withTiming(1, { duration: 2800, easing: Easing.inOut(Easing.sin) }), -1, true));
    });
    return () => {
      cancelAnimation(flow);
      // El halo queda en reposo, así al volver respira desde ahí.
      breath.set(0);
    };
  }, [focused, breath, flow]);

  const position = useAnimatedStyle(() => ({
    transform: [
      { translateX: cam.x.value - LABEL_WIDTH / 2 },
      { translateY: cam.y.value - CENTER_SIZE / 2 },
      { scale: starScale(cam.scale.value) },
    ],
  }));
  const halo = useAnimatedStyle(() => ({
    opacity: 0.25 + 0.25 * breath.value,
    transform: [{ scale: 1 + 0.18 * breath.value }],
  }));

  return (
    <Animated.View pointerEvents="none" style={[styles.star, { transformOrigin: [LABEL_WIDTH / 2, CENTER_SIZE / 2, 0] }, position]}>
      <View style={styles.centerBox}>
        <View style={styles.centerBack} />
        <Animated.View style={[styles.halo, halo]} />
        <Svg width={CENTER_SIZE} height={CENTER_SIZE} style={StyleSheet.absoluteFill}>
          <DialRing c={CENTER_SIZE / 2} radius={CENTER_RING} fills={spectrum} track={colors.lilac} progress={progress} appearDelay={APPEAR_DELAY} flow={flow} />
        </Svg>
        <LinearGradient colors={['#E4DAFF', colors.lilac, '#F2B6DE']} start={{ x: 0.15, y: 0 }} end={{ x: 0.85, y: 1 }} style={styles.orb}>
          <LinearGradient colors={['rgba(255,255,255,0.5)', 'rgba(255,255,255,0)']} style={styles.orbGloss} />
          <T size={14} weight={700} color={colors.onPrimary} numberOfLines={1} adjustsFontSizeToFit style={styles.labelText}>
            {name}
          </T>
        </LinearGradient>
      </View>
      <View style={styles.centerPill}>
        <T size={11} weight={700} color={colors.lilacSoft}>
          {formatPercent(progress)}
        </T>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  zoom: { position: 'absolute' },
  star: { position: 'absolute', left: 0, top: 0, width: LABEL_WIDTH, alignItems: 'center', gap: 6 },
  // Fondo para que las líneas no crucen el texto.
  label: {
    maxWidth: LABEL_WIDTH,
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: 'rgba(201,182,255,0.12)',
    backgroundColor: alpha(colors.bg, 0.82),
  },
  labelText: { textAlign: 'center' },
  centerBox: { width: CENTER_SIZE, height: CENTER_SIZE, alignItems: 'center', justifyContent: 'center' },
  centerBack: {
    position: 'absolute',
    width: CENTER_BACK,
    height: CENTER_BACK,
    borderRadius: CENTER_BACK / 2,
    backgroundColor: alpha(colors.bg, 0.88),
  },
  halo: {
    position: 'absolute',
    width: ORB + 4,
    height: ORB + 4,
    borderRadius: (ORB + 4) / 2,
    backgroundColor: colors.lilac,
    shadowColor: colors.lilac,
    shadowOpacity: 1,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 0 },
  },
  orb: {
    width: ORB,
    height: ORB,
    borderRadius: ORB / 2,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    overflow: 'hidden',
  },
  orbGloss: { position: 'absolute', top: 2, left: 8, right: 8, height: ORB * 0.45, borderRadius: ORB },
  centerPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: alpha(colors.lilac, 0.14),
    borderWidth: 1,
    borderColor: alpha(colors.lilac, 0.28),
  },
});

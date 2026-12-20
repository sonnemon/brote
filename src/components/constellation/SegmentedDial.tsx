import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  interpolateColor,
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Line, Path, RadialGradient, Stop } from 'react-native-svg';

import { GoalIcon } from '@/components/GoalIcon';
import { arcPath, DIAL_SEGMENTS, dialBox, dialStroke, segmentAngles, segmentFill, segmentTurn, sparklePath } from '@/lib/dial';
import { alpha, colors, mix } from '@/theme/tokens';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPath = Animated.createAnimatedComponent(Path);

/** Desfase entre un segmento y el siguiente: cada uno tiene su propia transición. */
const STAGGER = 70;
/** Marcas del bisel entre el anillo y el centro, una cada 5%. */
const TICKS = 20;

type Props = {
  /** Único en el mapa: nombra los degradados del SVG. */
  id: string;
  radius: number;
  color: string;
  icon: string;
  /** Avance de 0 a 1. */
  progress: number;
  /** Espera antes de encenderse la primera vez, para que el mapa se encienda en cascada. */
  appearDelay?: number;
};

/**
 * Dial de una meta: diez segmentos que se llenan por partes (de 1 en 1%) alrededor de su ícono, con un bisel de
 * reloj entre ambos. Cada segmento tiene su propia transición: se llenan uno tras otro, dan un pulso al completarse y
 * se vacían al revés si el avance baja. Cumplida, el centro se llena con el color de la meta y aparece un destello.
 */
export function SegmentedDial({ id, radius, color, icon, progress, appearDelay = 0 }: Props) {
  const p = Math.min(Math.max(progress, 0), 1);
  const done = p >= 1;
  const stroke = dialStroke(radius);
  const box = dialBox(radius);
  // El lienzo es más grande que el anillo para que quepan el halo y el destello.
  const canvas = Math.ceil(radius * 3.2);
  const c = canvas / 2;
  const light = mix(color, '#FFFFFF', 0.5);
  const deep = mix(color, colors.bg, 0.78);
  const discRadius = radius * 0.7;
  const iconSize = Math.max(9, Math.round(radius * 0.62));
  // Cada segmento un tono más intenso que el anterior: se nota hacia dónde avanza.
  const fills = Array.from({ length: DIAL_SEGMENTS }, (_, i) => mix(light, color, i / (DIAL_SEGMENTS - 1)));

  // Si ya se encendió una vez: después, el centro se llena sin esperar la cascada del principio.
  const started = useSharedValue(false);
  const lit = useSharedValue(0);

  useEffect(() => {
    // El centro se llena cuando terminan de llenarse los segmentos.
    const wait = (started.get() ? 0 : appearDelay) + (DIAL_SEGMENTS - 1) * STAGGER + 420;
    lit.set(done ? withDelay(wait, withTiming(1, { duration: 450 })) : withTiming(0, { duration: 250 }));
  }, [done, appearDelay, lit, started]);

  useEffect(() => {
    started.set(true);
  }, [started]);

  const glow = useAnimatedProps(() => ({ opacity: 0.35 + 0.65 * lit.value }));
  const litProps = useAnimatedProps(() => ({ opacity: lit.value }));
  const iconOn = useAnimatedStyle(() => ({ opacity: 1 - lit.value }));
  const iconDone = useAnimatedStyle(() => ({ opacity: lit.value }));

  return (
    <View style={{ width: box, height: box }}>
      <Svg width={canvas} height={canvas} style={[styles.canvas, { left: (box - canvas) / 2, top: (box - canvas) / 2 }]}>
        <Defs>
          <RadialGradient id={`${id}-glow`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity={0.5} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id={`${id}-disc`} cx="40%" cy="30%" r="75%">
            <Stop offset="0" stopColor="#2E2142" />
            <Stop offset="1" stopColor="#120C1F" />
          </RadialGradient>
          <RadialGradient id={`${id}-done`} cx="40%" cy="30%" r="75%">
            <Stop offset="0" stopColor="#FFFFFF" />
            <Stop offset="0.5" stopColor={light} />
            <Stop offset="1" stopColor={color} />
          </RadialGradient>
        </Defs>

        {p > 0 && <AnimatedCircle cx={c} cy={c} r={radius * 1.5} fill={`url(#${id}-glow)`} animatedProps={glow} />}
        {/* Fondo del dial: las líneas del mapa no se ven a través del anillo. */}
        <Circle cx={c} cy={c} r={radius + stroke / 2} fill={alpha(colors.bg, 0.88)} />

        <DialRing c={c} radius={radius} fills={fills} track={color} progress={p} appearDelay={appearDelay} />

        <Circle cx={c} cy={c} r={discRadius} fill={`url(#${id}-disc)`} stroke={alpha(color, 0.4)} strokeWidth={Math.max(radius * 0.028, 0.7)} />
        {done && (
          <AnimatedCircle
            cx={c}
            cy={c}
            r={discRadius}
            fill={`url(#${id}-done)`}
            stroke={alpha('#FFFFFF', 0.5)}
            strokeWidth={Math.max(radius * 0.028, 0.7)}
            animatedProps={litProps}
          />
        )}
        {done && <AnimatedPath d={sparklePath(c + radius * 0.86, c - radius * 0.86, Math.max(radius * 0.18, 3))} fill="#FFFFFF" animatedProps={litProps} />}
      </Svg>

      <Animated.View style={[styles.icon, iconOn]}>
        <GoalIcon name={icon} size={iconSize} color={p > 0 ? light : mix(color, colors.bg, 0.4)} strokeWidth={2.2} />
      </Animated.View>
      {done && (
        <Animated.View style={[styles.icon, iconDone]}>
          <GoalIcon name={icon} size={iconSize} color={deep} strokeWidth={2.2} />
        </Animated.View>
      )}
    </View>
  );
}

type RingProps = {
  /** Centro del anillo dentro del lienzo. */
  c: number;
  radius: number;
  /** Color de cada segmento lleno, desde arriba en sentido horario. */
  fills: readonly string[];
  /** Color de la pista, que se ve tenue donde el anillo todavía no se llenó. */
  track: string;
  /** Avance de 0 a 1. */
  progress: number;
  /** Espera antes de llenarse la primera vez. */
  appearDelay?: number;
  /**
   * Si se da, los colores giran alrededor del anillo: cuando `flow` avanza 1, cada color pasa al segmento siguiente
   * en sentido horario, fundiéndose de a poco con el que estaba.
   */
  flow?: SharedValue<number>;
};

/**
 * El anillo de un dial, para dibujar dentro de un lienzo SVG: diez segmentos que se llenan por partes (de 1 en 1%) y,
 * si hay lugar, un bisel de reloj por dentro. Cada segmento tiene su propia transición: se llenan uno tras otro, dan
 * un pulso al completarse y se vacían al revés si el avance baja.
 */
export function DialRing({ c, radius, fills, track, progress, appearDelay = 0, flow }: RingProps) {
  const p = Math.min(Math.max(progress, 0), 1);
  const stroke = dialStroke(radius);
  const arcs = segmentAngles(radius);
  const tickOuter = radius - stroke / 2 - radius * 0.1;
  const tickInner = tickOuter - radius * 0.07;

  // Último avance al que llegó el anillo y si ya se encendió una vez. Los segmentos los leen en sus efectos, que
  // corren antes que los de este componente; se actualizan aquí, al final.
  const previous = useSharedValue(0);
  const started = useSharedValue(false);

  useEffect(() => {
    previous.set(p);
    started.set(true);
  }, [p, previous, started]);

  return (
    <>
      {arcs.map((arc, i) => (
        <Path
          key={`track-${i}`}
          d={arcPath(c, c, radius, arc.start, arc.end)}
          stroke={track}
          strokeOpacity={0.17}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
        />
      ))}
      {arcs.map((arc, i) => (
        <Segment
          key={i}
          index={i}
          d={arcPath(c, c, radius, arc.start, arc.end)}
          length={radius * (arc.end - arc.start)}
          color={fills[i % fills.length]}
          palette={fills}
          flow={flow}
          width={stroke}
          progress={p}
          previous={previous}
          started={started}
          appearDelay={appearDelay}
        />
      ))}

      {radius >= 24 &&
        Array.from({ length: TICKS }, (_, k) => {
          const angle = -Math.PI / 2 + (k * 2 * Math.PI) / TICKS;
          return (
            <Line
              key={`tick-${k}`}
              x1={c + tickOuter * Math.cos(angle)}
              y1={c + tickOuter * Math.sin(angle)}
              x2={c + tickInner * Math.cos(angle)}
              y2={c + tickInner * Math.sin(angle)}
              stroke="#FFFFFF"
              strokeOpacity={k / TICKS < p ? 0.5 : 0.14}
              strokeWidth={Math.max(radius * 0.035, 0.9)}
              strokeLinecap="round"
            />
          );
        })}
    </>
  );
}

/** El color de `palette` que le toca al segmento `index` cuando los colores giraron `flow` segmentos. */
function flowColor(palette: readonly string[], index: number, flow: number): string {
  'worklet';
  const n = palette.length;
  const position = (((index - flow) % n) + n) % n;
  const from = Math.floor(position);
  return interpolateColor(position - from, [0, 1], [palette[from], palette[(from + 1) % n]]);
}

/** Un segmento del anillo: se llena (o vacía) en su turno y da un pulso al completarse. */
function Segment({
  index,
  d,
  length,
  color,
  palette,
  flow,
  width,
  progress,
  previous,
  started,
  appearDelay,
}: {
  index: number;
  d: string;
  length: number;
  /** Su color. Con `flow`, el que le toca de `palette` según cuánto giraron los colores. */
  color: string;
  palette: readonly string[];
  flow?: SharedValue<number>;
  width: number;
  progress: number;
  previous: SharedValue<number>;
  started: SharedValue<boolean>;
  appearDelay: number;
}) {
  const fill = useSharedValue(0);
  const thickness = useSharedValue(width);

  useEffect(() => {
    const current = fill.get();
    const target = segmentFill(progress, index);
    if (Math.abs(target - current) < 0.0005) return;
    // Su turno según cómo cambió el avance; si el segmento se montó de nuevo con el dial ya encendido, se llena en
    // cascada como al abrir el mapa.
    const turn = segmentTurn(previous.get(), progress, index) ?? segmentTurn(0, progress, index) ?? 0;
    const delay = (started.get() ? 0 : appearDelay) + Math.max(turn, 0) * STAGGER;
    const duration = 160 + 340 * Math.abs(target - current);
    fill.set(withDelay(delay, withTiming(target, { duration, easing: Easing.out(Easing.cubic) })));
    if (target >= 1) {
      thickness.set(
        withDelay(delay + duration - 60, withSequence(withTiming(width * 1.45, { duration: 130 }), withTiming(width, { duration: 150 }))),
      );
    }
  }, [progress, index, width, appearDelay, previous, started, fill, thickness]);

  const animatedProps = useAnimatedProps(() => {
    const props = {
      strokeDashoffset: length * (1 - fill.value),
      // Sin avance no se dibuja: la punta redondeada dejaría un punto.
      strokeOpacity: fill.value < 0.01 ? 0 : 1,
      strokeWidth: thickness.value,
    };
    return flow ? { ...props, stroke: flowColor(palette, index, flow.value) } : props;
  });

  return (
    <AnimatedPath d={d} stroke={color} strokeLinecap="round" strokeDasharray={[length, length]} fill="none" animatedProps={animatedProps} />
  );
}

const styles = StyleSheet.create({
  canvas: { position: 'absolute' },
  icon: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
});

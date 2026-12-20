import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { interpolate, interpolateColor, useAnimatedStyle, useDerivedValue, withSpring } from 'react-native-reanimated';

import { alpha, colors } from '@/theme/tokens';

import { Icon } from './Icon';
import { T } from './T';

const TRACK_W = 40;
const TRACK_H = 24;
const THUMB = 18;
const TRAVEL = TRACK_W - THUMB - 6;
const SPRING = { damping: 16, stiffness: 220, mass: 0.7 };

// Colores ya resueltos: los worklets corren en el hilo de UI y no pueden llamar funciones del hilo de JS.
const TRACK_OFF = alpha(colors.lilac, 0.14);
const TRACK_BORDER_OFF = alpha(colors.lilac, 0.28);
const TRACK_BORDER_ON = alpha('#FFFFFF', 0.4);
const LILAC = colors.lilac;
const THUMB_OFF = colors.textSecondary;
const THUMB_ON = colors.onPrimary;

/**
 * Cápsula con un switch propio para pasar a horizontal. Toda la cápsula se toca; al encenderse el teléfono del
 * ícono se acuesta, el riel se llena de lila y el borde se ilumina, todo con el mismo resorte.
 */
export function OrientationToggle({ value, onChange, label }: { value: boolean; onChange: (next: boolean) => void; label: string }) {
  const progress = useDerivedValue(() => withSpring(value ? 1 : 0, SPRING));

  const pill = useAnimatedStyle(() => ({
    borderColor: interpolateColor(progress.value, [0, 1], ['rgba(201,182,255,0.2)', 'rgba(201,182,255,0.5)']),
    backgroundColor: interpolateColor(progress.value, [0, 1], ['rgba(23,19,44,0.6)', 'rgba(52,40,96,0.7)']),
  }));
  const phone = useAnimatedStyle(() => ({ transform: [{ rotate: `${interpolate(progress.value, [0, 1], [0, -90])}deg` }] }));
  const track = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], [TRACK_OFF, LILAC]),
    borderColor: interpolateColor(progress.value, [0, 1], [TRACK_BORDER_OFF, TRACK_BORDER_ON]),
  }));
  const thumb = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.value * TRAVEL }],
    backgroundColor: interpolateColor(progress.value, [0, 1], [THUMB_OFF, THUMB_ON]),
  }));

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      hitSlop={6}
      style={({ pressed }) => pressed && styles.pressed}
    >
      <Animated.View style={[styles.pill, pill]}>
        <Animated.View style={phone}>
          <Icon name="phone" size={18} color={value ? colors.lilac : colors.textSecondary} />
        </Animated.View>
        <T size={13} weight={600} color={value ? colors.textStrong : colors.textSecondary}>
          {label}
        </T>
        <Animated.View style={[styles.track, track]}>
          <Animated.View style={[styles.thumb, thumb]}>
            <View style={styles.thumbShine} />
          </Animated.View>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    height: 44,
    paddingLeft: 14,
    paddingRight: 10,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  track: {
    width: TRACK_W,
    height: TRACK_H,
    marginLeft: 4,
    borderRadius: TRACK_H / 2,
    borderWidth: 1,
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  thumb: {
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
  },
  thumbShine: { position: 'absolute', top: 2, left: 4, width: 7, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.35)' },
  pressed: { opacity: 0.85 },
});

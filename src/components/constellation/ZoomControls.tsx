import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle, withTiming } from 'react-native-reanimated';

import { Icon } from '@/components/Icon';
import { useStrings } from '@/i18n';
import { colors } from '@/theme/tokens';

type Props = {
  scale: SharedValue<number>;
  minScale: number;
  maxScale: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
};

/** Qué tan apagado queda un botón cuando el zoom ya llegó a su límite. */
const AT_LIMIT = 0.35;
const BUTTON = 44;
/** Medidas de la cápsula (dos botones, la línea entre ellos y el borde): el mapa no pone estrellas debajo. */
export const ZOOM_CONTROLS_SIZE = { width: BUTTON, height: 2 * BUTTON + 1 + 2 };

/**
 * Acercar y alejar con botones, en una cápsula vertical del mismo vidrio que el switch de horizontal. Cada botón se
 * apaga cuando el zoom llega a su límite.
 */
export function ZoomControls({ scale, minScale, maxScale, onZoomIn, onZoomOut }: Props) {
  const s = useStrings();
  const plus = useAnimatedStyle(() => ({ opacity: withTiming(scale.value >= maxScale * 0.995 ? AT_LIMIT : 1, { duration: 160 }) }));
  const minus = useAnimatedStyle(() => ({ opacity: withTiming(scale.value <= minScale * 1.005 ? AT_LIMIT : 1, { duration: 160 }) }));

  return (
    <View style={styles.pill}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={s.constellation.zoomIn}
        onPress={onZoomIn}
        hitSlop={{ top: 6, left: 6, right: 6 }}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        <Animated.View style={plus}>
          <Icon name="plus" size={18} color={colors.text} strokeWidth={2.4} />
        </Animated.View>
      </Pressable>
      <View style={styles.divider} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={s.constellation.zoomOut}
        onPress={onZoomOut}
        hitSlop={{ bottom: 6, left: 6, right: 6 }}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        <Animated.View style={minus}>
          <Icon name="minus" size={18} color={colors.text} strokeWidth={2.4} />
        </Animated.View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    width: ZOOM_CONTROLS_SIZE.width,
    borderRadius: BUTTON / 2,
    borderWidth: 1,
    borderColor: 'rgba(201,182,255,0.2)',
    backgroundColor: 'rgba(23,19,44,0.6)',
    overflow: 'hidden',
  },
  button: { width: BUTTON - 2, height: BUTTON, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: 'rgba(201,182,255,0.14)' },
  divider: { height: 1, marginHorizontal: 11, backgroundColor: 'rgba(201,182,255,0.16)' },
});

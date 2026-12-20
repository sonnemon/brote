import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';

import { useStrings } from '@/i18n';
import { alpha, colors } from '@/theme/tokens';

import { Icon } from './Icon';
import { T } from './T';

const openNewGoal = () => router.push('/goal/new');

const ORB = 46;
const ORB_COLORS = ['#E4DAFF', colors.lilac, '#F2B6DE'] as const;

/**
 * Botón de crear meta del header de Inicio: un orbe pequeño, como el de la marca. Lleva un halo detrás, un
 * degradado lila a rosa, un brillo de vidrio en la mitad superior y un aro claro; al tocarlo se hunde con un rebote.
 */
export function NewGoalButton() {
  const s = useStrings();
  const [scale] = useState(() => new Animated.Value(1));
  const press = (to: number) => Animated.spring(scale, { toValue: to, useNativeDriver: true, damping: 14, stiffness: 320 }).start();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={s.tabs.newGoal}
      onPress={openNewGoal}
      onPressIn={() => press(0.9)}
      onPressOut={() => press(1)}
      hitSlop={8}
    >
      <Animated.View style={[styles.orbWrap, { transform: [{ scale }] }]}>
        <View style={styles.halo} />
        <LinearGradient colors={ORB_COLORS} start={{ x: 0.15, y: 0 }} end={{ x: 0.85, y: 1 }} style={styles.orb}>
          <LinearGradient colors={['rgba(255,255,255,0.55)', 'rgba(255,255,255,0)']} style={styles.gloss} />
          <Icon name="plus" size={22} color={colors.onPrimary} strokeWidth={2.6} />
        </LinearGradient>
      </Animated.View>
    </Pressable>
  );
}

/** Fila punteada al final de la lista: el lugar donde aparecería la próxima meta. */
export function NewGoalRow({ height = 72 }: { height?: number }) {
  const s = useStrings();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={s.tabs.newGoal}
      onPress={openNewGoal}
      style={({ pressed }) => [styles.row, { height }, pressed && styles.rowPressed]}
    >
      <View style={styles.rowIcon}>
        <Icon name="plus" size={18} color={colors.lilac} strokeWidth={2.4} />
      </View>
      <T size={15} weight={600} color={colors.lilacSoft}>
        {s.tabs.newGoal}
      </T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  orbWrap: { width: ORB, height: ORB, alignItems: 'center', justifyContent: 'center' },
  // Halo difuso detrás del orbe: la sombra de color hace de resplandor sobre el fondo oscuro.
  halo: {
    position: 'absolute',
    width: ORB,
    height: ORB,
    borderRadius: ORB / 2,
    backgroundColor: colors.lilac,
    shadowColor: '#D8A8FF',
    shadowOpacity: 0.85,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 4 },
  },
  orb: {
    width: ORB,
    height: ORB,
    borderRadius: ORB / 2,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  // Reflejo de vidrio: un óvalo claro que se desvanece hacia abajo, en la parte alta del orbe.
  gloss: { position: 'absolute', top: 2, left: 7, right: 7, height: ORB * 0.48, borderRadius: ORB / 2 },
  row: {
    borderRadius: 24,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: alpha(colors.lilac, 0.32),
    backgroundColor: alpha(colors.lilac, 0.04),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  rowPressed: { backgroundColor: alpha(colors.lilac, 0.1) },
  rowIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: alpha(colors.lilac, 0.14),
    alignItems: 'center',
    justifyContent: 'center',
  },
});

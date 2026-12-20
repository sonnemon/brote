import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import type { Tabs } from 'expo-router/js-tabs';
import { useEffect, useState, type ComponentProps } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useStrings } from '@/i18n';
import { colors } from '@/theme/tokens';

import { Icon, type UiIconName } from './Icon';
import { T } from './T';

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

/** Espacio que deja cada pantalla al final para que el contenido no quede debajo de la barra. */
export const TAB_BAR_SPACE = 110;

const TABS: { name: string; label: 'home' | 'constellation' | 'settings'; icon: UiIconName }[] = [
  { name: 'index', label: 'home', icon: 'sprout' },
  { name: 'constellation', label: 'constellation', icon: 'constellation' },
  { name: 'settings', label: 'settings', icon: 'gear' },
];

const TAB_WIDTH = 96;
const BAR_HEIGHT = 64;
const PADDING = 6;
/** Alto útil de cada tab: la cápsula menos su relleno y su borde de 1 punto. */
const TAB_HEIGHT = BAR_HEIGHT - PADDING * 2 - 2;

/**
 * Barra flotante solo con secciones: crear una meta vive en cada pantalla, no aquí. La cápsula se ajusta a sus
 * tabs (no ocupa todo el ancho) y el resaltado se desliza hasta el tab activo.
 */
export function OrbeTabBar({ state, navigateToTab }: TabBarProps) {
  const insets = useSafeAreaInsets();
  const s = useStrings();
  const activeName = state.routes[state.index].name;
  const activeIndex = Math.max(
    TABS.findIndex((tab) => tab.name === activeName),
    0,
  );

  const [offset] = useState(() => new Animated.Value(activeIndex * TAB_WIDTH));
  useEffect(() => {
    Animated.spring(offset, { toValue: activeIndex * TAB_WIDTH, useNativeDriver: true, damping: 18, stiffness: 220, mass: 0.8 }).start();
  }, [activeIndex, offset]);

  // La constelación es una vista a pantalla completa (y puede girar a horizontal): ahí la barra se oculta.
  if (activeName === 'constellation') return null;

  return (
    <View style={[styles.wrap, { bottom: Math.max(insets.bottom - 12, 12) }]} pointerEvents="box-none">
      <View style={styles.shadow}>
        <View accessibilityRole="tablist" style={styles.bar}>
          <BlurView intensity={30} tint="dark" style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, styles.tint]} />
          {/* Brillo fino en el borde superior, como la luz que cae sobre un vidrio. */}
          <LinearGradient
            colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.18)', 'rgba(255,255,255,0)']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.highlight}
          />

          <Animated.View style={[styles.indicator, { transform: [{ translateX: offset }] }]}>
            <LinearGradient
              colors={['rgba(201,182,255,0.30)', 'rgba(231,185,240,0.14)']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.indicatorFill}
            />
          </Animated.View>

          {TABS.map((tab, index) => {
            const active = index === activeIndex;
            const routeKey = state.routes.find((route) => route.name === tab.name)?.key;
            return (
              <Pressable
                key={tab.name}
                accessibilityRole="tab"
                accessibilityLabel={s.tabs[tab.label]}
                accessibilityState={{ selected: active }}
                onPress={() => routeKey && !active && navigateToTab(routeKey)}
                style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
              >
                <Icon name={tab.icon} size={22} color={active ? colors.lilac : colors.textTertiary} strokeWidth={active ? 2.2 : 1.8} />
                <T size={11} weight={active ? 600 : 500} color={active ? colors.textStrong : colors.textTertiary} numberOfLines={1}>
                  {s.tabs[tab.label]}
                </T>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  // La sombra va en una capa aparte: la cápsula recorta su contenido y con eso también recortaría la sombra.
  shadow: {
    borderRadius: BAR_HEIGHT / 2,
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
  },
  bar: {
    height: BAR_HEIGHT,
    padding: PADDING,
    borderRadius: BAR_HEIGHT / 2,
    borderWidth: 1,
    borderColor: 'rgba(201,182,255,0.16)',
    flexDirection: 'row',
    overflow: 'hidden',
  },
  tint: { backgroundColor: 'rgba(14,12,32,0.74)' },
  highlight: { position: 'absolute', top: 0, left: 24, right: 24, height: 1 },
  indicator: {
    position: 'absolute',
    top: PADDING,
    left: PADDING,
    width: TAB_WIDTH,
    height: TAB_HEIGHT,
    borderRadius: TAB_HEIGHT / 2,
    borderWidth: 1,
    borderColor: 'rgba(201,182,255,0.28)',
    overflow: 'hidden',
  },
  indicatorFill: { flex: 1 },
  tab: { width: TAB_WIDTH, alignItems: 'center', justifyContent: 'center', gap: 3 },
  pressed: { transform: [{ scale: 0.94 }], opacity: 0.85 },
});

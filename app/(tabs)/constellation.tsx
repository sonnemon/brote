import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConstellationMap } from '@/components/constellation/ConstellationMap';
import { NebulaBackground } from '@/components/NebulaBackground';
import { OrientationToggle } from '@/components/OrientationToggle';
import { T } from '@/components/T';
import { RoundButton } from '@/components/ui';
import { useAccount } from '@/db/account';
import { useGoals } from '@/db/store';
import { useStrings } from '@/i18n';
import { centerName, shownGoals } from '@/lib/constellation';
import { canToggleLandscape, setLandscape } from '@/lib/orientation';
import { colors } from '@/theme/tokens';

/** Alto de la fila de controles (volver y horizontal) más su margen. */
const CONTROLS_SPACE = 64;
/** El fondo se extiende más allá de la pantalla para poder desplazarse con el mapa sin mostrar bordes. */
const DRIFT_BLEED = 40;

/**
 * Constelación a pantalla completa, sin título ni tab bar: el mapa, volver a Inicio y pasar a horizontal arriba, y los
 * botones de zoom abajo a la derecha. Tocar una meta todavía no hace nada.
 */
export default function ConstellationScreen() {
  const insets = useSafeAreaInsets();
  const s = useStrings();
  const { width, height } = useWindowDimensions();
  const { email } = useAccount();
  // Como en Inicio: las sub-metas de una meta archivada no aparecen.
  const allGoals = useGoals();
  const goals = useMemo(() => shownGoals(allGoals), [allGoals]);
  const [landscape, setLandscapeState] = useState(false);
  const driftX = useSharedValue(0);
  const driftY = useSharedValue(0);

  const toggleLandscape = (on: boolean) => {
    setLandscapeState(on);
    setLandscape(on);
  };

  // Al salir de la vista (volver a Inicio o cambiar de tab) el teléfono regresa a vertical.
  useFocusEffect(
    useCallback(
      () => () => {
        setLandscapeState(false);
        setLandscape(false);
      },
      [],
    ),
  );

  const background = useAnimatedStyle(() => ({ transform: [{ translateX: driftX.value }, { translateY: driftY.value }] }));

  return (
    <View style={styles.screen}>
      <Animated.View style={[styles.background, background]} pointerEvents="none">
        <NebulaBackground variant={1} />
      </Animated.View>

      {goals.length > 0 ? (
        <ConstellationMap
          goals={goals}
          centerName={centerName(email, s.constellation.you)}
          width={width}
          height={height}
          top={insets.top + CONTROLS_SPACE}
          bottom={insets.bottom + 12}
          left={insets.left}
          right={insets.right}
          drift={{ x: driftX, y: driftY }}
          zoomControls={{ right: Math.max(insets.right, 20), bottom: insets.bottom + 20 }}
        />
      ) : (
        <View style={styles.empty} pointerEvents="none">
          <T size={14} color={colors.textSecondary} style={styles.emptyText}>
            {s.constellation.empty}
          </T>
        </View>
      )}

      <View
        style={[
          styles.controls,
          { paddingTop: insets.top + 8, paddingLeft: Math.max(insets.left, 20), paddingRight: Math.max(insets.right, 20) },
        ]}
        pointerEvents="box-none"
      >
        <RoundButton icon="back" label={s.constellation.backHome} onPress={() => router.navigate('/')} />
        {canToggleLandscape && <OrientationToggle value={landscape} onChange={toggleLandscape} label={s.constellation.landscape} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  background: { position: 'absolute', top: -DRIFT_BLEED, left: -DRIFT_BLEED, right: -DRIFT_BLEED, bottom: -DRIFT_BLEED },
  controls: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  empty: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', padding: 40 },
  emptyText: { textAlign: 'center' },
});

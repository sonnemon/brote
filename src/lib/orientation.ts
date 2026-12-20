import * as ScreenOrientation from 'expo-screen-orientation';
import { Platform } from 'react-native';

/**
 * El teléfono va siempre en vertical; solo la constelación puede pasar a horizontal, con su switch. En iPad
 * la app gira libremente (el diseño ancho ya se adapta), así que ahí no se bloquea nada ni se muestra el switch.
 */
export const canToggleLandscape = !(Platform.OS === 'ios' && Platform.isPad);

// El sistema puede rechazar el bloqueo (por ejemplo, en una ventana redimensionable): se ignora y la app sigue.
const ignore = () => {};

export function initOrientation() {
  if (canToggleLandscape) ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(ignore);
  else ScreenOrientation.unlockAsync().catch(ignore);
}

export function setLandscape(on: boolean) {
  if (!canToggleLandscape) return;
  const lock = on ? ScreenOrientation.OrientationLock.LANDSCAPE : ScreenOrientation.OrientationLock.PORTRAIT_UP;
  ScreenOrientation.lockAsync(lock).catch(ignore);
}

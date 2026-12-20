import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import {
  createDevPurchases,
  createUnavailablePurchases,
  isPlusActive,
  isTrialActive,
  latestPlusUntil,
  trialDaysLeft,
  trialEndsAt,
  type PlanId,
  type PurchasesProvider,
} from '@/lib/purchases';

import {
  ApiError,
  apiRequest,
  authRequest,
  clearTokens,
  currentRefreshToken,
  hasStoredSession,
  isCloudConfigured,
  onSessionEnded,
  refreshSession,
  saveTokens,
  type AuthUser,
  type Tokens,
} from './cloud';
import { deleteKv, getKv, setKv } from './repo';
import {
  createRevenueCatPurchases,
  identifyRevenueCat,
  initRevenueCat,
  isRevenueCatEnabled,
  refreshRevenueCat,
} from './revenuecat';
import { reloadGoals, setAfterWrite } from './store';
import { clearLocalData, forgetSyncUser, hasUnbackedChanges, performSync } from './sync';

const DEV_PLUS_KEY = 'dev_plus_until';
const SERVER_PLUS_KEY = 'server_plus_until';
const LAST_SYNC_KEY = 'last_sync_at';
const TRIAL_KEY = 'trial_started_at';
/** Último entitlement conocido de RevenueCat, para arrancar sin red. */
const STORE_PLUS_KEY = 'store_plus_until';
/** La última cuenta con sesión, para arrancar sin red sabiendo quién es (la sesión es el refresh token). */
const ACCOUNT_KEY = 'account';
const WRITE_DEBOUNCE_MS = 1500;

export type SyncStatus = 'idle' | 'syncing' | 'error';

export type Account = {
  /** Pro activo: comprado o dentro de la prueba gratis. */
  isPlus: boolean;
  /** Compró Pro (de por vida o desde el servidor). */
  purchased: boolean;
  /** Días de prueba que quedan; 0 si terminó. Sin uso si ya compró. */
  trialDaysLeft: number;
  /** Hasta cuándo dura Pro (fin de prueba o de la compra); null si ya venció. Lo usan los widgets. */
  proUntil: string | null;
  email: string | null;
  cloudConfigured: boolean;
  syncStatus: SyncStatus;
  lastSyncAt: string | null;
};

/**
 * RevenueCat si hay clave configurada. Sin clave, el stub de desarrollo (que nunca existe en
 * producción) o, en un build de producción, ninguna compra posible.
 */
const purchases: PurchasesProvider = isRevenueCatEnabled
  ? createRevenueCatPurchases()
  : __DEV__
    ? createDevPurchases({ get: () => getKv(DEV_PLUS_KEY), set: (value) => setKv(DEV_PLUS_KEY, value) })
    : createUnavailablePurchases();

let session: AuthUser | null = null;
let syncStatus: SyncStatus = 'idle';

/** La prueba empieza la primera vez que se abre la app (o la primera vez tras esta versión). */
function trialStartedAt(): string {
  let started = getKv(TRIAL_KEY);
  if (!started) {
    started = new Date().toISOString();
    setKv(TRIAL_KEY, started);
  }
  return started;
}

/** Pro comprado: tienda (RevenueCat), servidor (plus_until en brote-api) o stub de desarrollo. */
function purchasedUntil(): string | null {
  const dev = __DEV__ && !isRevenueCatEnabled ? getKv(DEV_PLUS_KEY) : null;
  return latestPlusUntil(dev, getKv(SERVER_PLUS_KEY), getKv(STORE_PLUS_KEY));
}

function setStoreUntil(until: string | null) {
  if (until === getKv(STORE_PLUS_KEY)) return;
  if (until) setKv(STORE_PLUS_KEY, until);
  else deleteKv(STORE_PLUS_KEY);
  publish();
  requestSync();
}

function computePlus(): boolean {
  const now = new Date();
  return isPlusActive(purchasedUntil(), now) || isTrialActive(trialStartedAt(), now);
}

function compute(): Account {
  const now = new Date();
  const until = purchasedUntil();
  const purchased = isPlusActive(until, now);
  const trialEnd = trialEndsAt(trialStartedAt());
  const inTrial = trialEnd > now;
  return {
    isPlus: purchased || inTrial,
    purchased,
    trialDaysLeft: trialDaysLeft(trialStartedAt(), now),
    proUntil: purchased ? until : inTrial ? trialEnd.toISOString() : null,
    email: session?.email ?? null,
    cloudConfigured: isCloudConfigured,
    syncStatus,
    lastSyncAt: getKv(LAST_SYNC_KEY),
  };
}

let snapshot = compute();
const listeners = new Set<() => void>();

function publish() {
  snapshot = compute();
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const subscribeAccount = subscribe;

export function useAccount(): Account {
  return useSyncExternalStore(subscribe, () => snapshot);
}

export const isPlusNow = () => snapshot.isPlus;

export const getAccount = () => snapshot;

// --- Sincronización -------------------------------------------------------

let debounce: ReturnType<typeof setTimeout> | null = null;
let running = false;
let rerun = false;
/** Mientras se borra la cuenta no se sincroniza: subiría las metas de vuelta al respaldo recién borrado. */
let deletingAccount = false;

async function runSyncNow() {
  if (!isCloudConfigured || !session || deletingAccount || !computePlus()) return;
  if (running) {
    rerun = true;
    return;
  }
  running = true;
  syncStatus = 'syncing';
  publish();
  try {
    const { pulled } = await performSync(session.id);
    if (pulled > 0) reloadGoals();
    setKv(LAST_SYNC_KEY, new Date().toISOString());
    syncStatus = 'idle';
  } catch {
    // Lo pendiente sigue marcado con dirty y se reintenta en el próximo disparador.
    syncStatus = 'error';
  } finally {
    running = false;
    publish();
    if (rerun) {
      rerun = false;
      void runSyncNow();
    }
  }
}

export function requestSync(delayMs = 0) {
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => {
    debounce = null;
    void runSyncNow();
  }, delayMs);
}

async function refreshProfile() {
  if (!isCloudConfigured || !session) return;
  try {
    const profile = await apiRequest<{ plus_until: string | null }>('GET', '/v1/me');
    if (profile.plus_until) setKv(SERVER_PLUS_KEY, profile.plus_until);
    else deleteKv(SERVER_PLUS_KEY);
  } catch {
    // Sin red se conserva el último valor conocido.
  }
}

function readKnownAccount(): AuthUser | null {
  const raw = getKv(ACCOUNT_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

async function onSessionChanged(next: AuthUser | null) {
  if (next) setKv(ACCOUNT_KEY, JSON.stringify({ id: next.id, email: next.email ?? null }));
  else deleteKv(ACCOUNT_KEY);
  const changedUser = next?.id !== session?.id;
  session = next;
  // Las compras siguen a la cuenta: al entrar en otro celular se recupera Pro. Se identifica antes de
  // avisar, para que la pantalla vea la sesión y el Pro de esa cuenta a la vez.
  if (changedUser) await identifyRevenueCat(next?.id ?? null);
  publish();
  if (next && changedUser) {
    await refreshProfile();
    publish();
    requestSync();
  }
}

/** Recupera la sesión guardada. Sin red se queda con la última cuenta conocida y el sync reintenta luego. */
function restoreSession() {
  // El servidor terminó la sesión (cerrada en otro celular, revocada o cuenta borrada).
  onSessionEnded(() => void onSessionChanged(null));

  const known = readKnownAccount();
  if (!hasStoredSession()) {
    if (known) void onSessionChanged(null);
    return;
  }
  refreshSession()
    .then((tokens) => onSessionChanged(tokens.user))
    .catch((e) => {
      if (e instanceof ApiError && e.code === 'NETWORK' && known) void onSessionChanged(known);
      // Un 401 ya cerró la sesión con onSessionEnded.
    });
}

/** Arranca sesión, disparadores de sync y escucha de foreground. Devuelve la limpieza. */
export function initAccount(): () => void {
  setAfterWrite(() => requestSync(WRITE_DEBOUNCE_MS));
  const stopRevenueCat = initRevenueCat(setStoreUntil);

  if (isCloudConfigured) restoreSession();

  // Al terminar la prueba con la app abierta, se bloquea Pro en ese momento.
  const msToTrialEnd = trialEndsAt(trialStartedAt()).getTime() - Date.now();
  const trialTimer = msToTrialEnd > 0 && msToTrialEnd < 2 ** 31 - 1 ? setTimeout(publish, msToTrialEnd + 1000) : null;

  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      publish(); // Recalcula la prueba aunque no haya red.
      void refreshRevenueCat();
      void refreshProfile().then(publish);
      requestSync();
    }
  });

  return () => {
    setAfterWrite(null);
    stopRevenueCat();
    if (trialTimer) clearTimeout(trialTimer);
    appState.remove();
  };
}

// --- Compras --------------------------------------------------------------

export async function purchasePlan(plan: PlanId) {
  await purchases.purchase(plan);
  publish();
  requestSync();
}

/** Devuelve true si había una compra vigente. */
export async function restorePurchases(): Promise<boolean> {
  const until = await purchases.restore();
  publish();
  return isPlusActive(until, new Date());
}

export function clearDevPlus() {
  if (!__DEV__) return;
  deleteKv(DEV_PLUS_KEY);
  publish();
}

/** Solo desarrollo: da la prueba por terminada (o la reinicia) para probar el bloqueo. */
export function setDevTrialEnded(ended: boolean) {
  if (!__DEV__) return;
  setKv(TRIAL_KEY, new Date(Date.now() - (ended ? 8 : 0) * 86_400_000).toISOString());
  publish();
}

// --- Cuenta ---------------------------------------------------------------

export class CloudNotConfiguredError extends Error {}

function requireCloud() {
  if (!isCloudConfigured) throw new CloudNotConfiguredError();
}

/**
 * Envía el código de entrada (la primera vez crea la cuenta). La cuenta de revisión de App Store usa
 * la misma pantalla con un código fijo configurado en sonnemon-auth.
 */
export async function sendEmailCode(email: string) {
  requireCloud();
  await authRequest('POST', '/v1/sign-in/otp', { email: email.trim() });
}

export async function verifyEmailCode(email: string, code: string) {
  requireCloud();
  const tokens = await authRequest<Tokens>('POST', '/v1/sign-in/otp/verify', {
    email: email.trim(),
    code: code.trim(),
  });
  await saveTokens(tokens);
  await onSessionChanged(tokens.user);
}

/** Cierra la sesión en sonnemon-auth (si hay red) y la olvida en este celular. */
async function endSession() {
  const token = currentRefreshToken();
  if (token) await authRequest('POST', '/v1/sign-out', { refreshToken: token }).catch(() => {});
  await clearTokens();
  deleteKv(ACCOUNT_KEY);
  session = null;
  await identifyRevenueCat(null);
}

async function waitForSync() {
  while (running) await new Promise((resolve) => setTimeout(resolve, 100));
}

/**
 * Antes de cerrar sesión: sube lo pendiente. Devuelve false si queda algo sin respaldar (sin red o sin
 * Pro), para avisar que se perderá.
 */
export async function syncBeforeSignOut(): Promise<boolean> {
  if (!session) return true;
  if (debounce) {
    clearTimeout(debounce);
    debounce = null;
  }
  await waitForSync();
  await runSyncNow();
  await waitForSync();
  return session ? !hasUnbackedChanges(session.id) : true;
}

/** Cierra la sesión y quita las metas del celular: son de la cuenta y siguen en su respaldo. */
export async function signOut() {
  if (debounce) {
    clearTimeout(debounce);
    debounce = null;
  }
  await waitForSync();
  requireCloud();
  await endSession();
  clearLocalData();
  deleteKv(SERVER_PLUS_KEY);
  deleteKv(LAST_SYNC_KEY);
  reloadGoals();
  publish();
}

/**
 * Borra el respaldo en la nube (brote-api) y luego la cuenta (sonnemon-auth). Las metas de este
 * celular se conservan. La compra de Pro sigue ligada a la cuenta de la tienda y se puede restaurar.
 */
export async function deleteAccount() {
  requireCloud();
  if (deletingAccount) return;
  deletingAccount = true;
  try {
    if (debounce) {
      clearTimeout(debounce);
      debounce = null;
    }
    await waitForSync();
    await apiRequest('DELETE', '/v1/me');
    await authRequest('DELETE', '/v1/me', undefined, { token: true });
  } finally {
    // Si algo falló, la cuenta sigue y el sync vuelve a subir lo que haga falta.
    deletingAccount = false;
  }
  // El usuario ya no existe: se olvida la sesión sin llamar al servidor. Primero la sesión en memoria,
  // para que ningún sync arranque con ella mientras se borra el token.
  session = null;
  deleteKv(ACCOUNT_KEY);
  await clearTokens();
  await identifyRevenueCat(null);
  // Las metas se quedan en el celular, sin dueño: si entra otra cuenta, se suben a ella.
  forgetSyncUser();
  deleteKv(SERVER_PLUS_KEY);
  deleteKv(LAST_SYNC_KEY);
  publish();
}

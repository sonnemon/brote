import * as SecureStore from 'expo-secure-store';

/**
 * Clientes HTTP de los dos servicios de la nube:
 *
 * - sonnemon-auth ({@link authRequest}): entrar con código por correo, renovar tokens, cerrar sesión
 *   y borrar la cuenta. Cada llamada lleva la publishable key de la app.
 * - brote-api ({@link apiRequest}): los datos respaldados (ver docs/brote-api.md). Cada llamada lleva el
 *   access token (un JWT que dura 15 minutos).
 *
 * El refresh token vive en el Keychain y rota en cada uso; el access token solo en memoria.
 */

export const cloudConfig = {
  /** sonnemon-auth: la cuenta y la sesión. */
  authUrl: process.env.EXPO_PUBLIC_AUTH_URL || 'https://auth.sonnemon.com',
  /** Publishable key de Brote en sonnemon-auth (`pk_…`). Es pública, no un secreto. */
  authPublishableKey: process.env.EXPO_PUBLIC_AUTH_PUBLISHABLE_KEY ?? '',
  /** brote-api: metas y registros respaldados. En un celular, la IP de la Mac en lugar de localhost. */
  apiUrl: process.env.EXPO_PUBLIC_API_URL ?? '',
};

/** Sin los dos servicios configurados, la cuenta y el respaldo quedan apagados. */
export const isCloudConfigured = Boolean(cloudConfig.authPublishableKey && cloudConfig.apiUrl);

/** Una llamada fallida; `code` es el código de error del servidor, o NETWORK si no hubo respuesta. */
export class ApiError extends Error {
  constructor(
    public code: string,
    public status = 0,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

export type AuthUser = { id: string; email: string | null };

/** Lo que devuelve sonnemon-auth al entrar y al renovar. */
export type Tokens = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  sessionId: string;
  user: AuthUser;
};

// --- Refresh token ----------------------------------------------------------

const REFRESH_KEY = 'brote.refreshToken';
let refreshToken: string | null | undefined;

const tokenStore = {
  get(): string | null {
    if (refreshToken !== undefined) return refreshToken;
    try {
      refreshToken = SecureStore.getItem(REFRESH_KEY);
    } catch {
      refreshToken = null;
    }
    return refreshToken;
  },
  async set(value: string | null) {
    refreshToken = value;
    try {
      if (value) await SecureStore.setItemAsync(REFRESH_KEY, value);
      else await SecureStore.deleteItemAsync(REFRESH_KEY);
    } catch {
      // Sin Keychain la sesión dura lo que la app abierta.
    }
  },
};

// --- Sesión -----------------------------------------------------------------

let access: { token: string; expiresAt: number } | null = null;
let refreshing: Promise<Tokens> | null = null;
let onEnded: () => void = () => {};

/** Se renueva este tiempo antes de que venza el access token. */
const EARLY_REFRESH_MS = 30_000;

/** Corre cuando el servidor termina la sesión (cerrada en otro lado, revocada, cuenta borrada). */
export function onSessionEnded(fn: () => void) {
  onEnded = fn;
}

export function hasStoredSession() {
  return Boolean(tokenStore.get());
}

export async function saveTokens(tokens: Tokens) {
  access = { token: tokens.accessToken, expiresAt: Date.now() + tokens.expiresIn * 1000 };
  await tokenStore.set(tokens.refreshToken);
}

/** Olvida la sesión en este celular. */
export async function clearTokens() {
  access = null;
  await tokenStore.set(null);
}

export function currentRefreshToken() {
  return tokenStore.get();
}

/**
 * Tokens nuevos a partir del refresh token guardado. Una renovación a la vez: el refresh token rota, y
 * presentar uno viejo revoca toda la sesión.
 */
export function refreshSession(): Promise<Tokens> {
  refreshing ??= (async () => {
    try {
      const token = tokenStore.get();
      if (!token) throw new ApiError('no_session', 401);
      const tokens = await authRequest<Tokens>('POST', '/v1/token/refresh', { refreshToken: token });
      await saveTokens(tokens);
      return tokens;
    } catch (e) {
      // La sesión terminó (no es solo falta de red): se olvida.
      if (e instanceof ApiError && e.status === 401) {
        await clearTokens();
        onEnded();
      }
      throw e;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Un access token vigente, renovado si está por vencer. */
async function accessToken(): Promise<string> {
  if (access && access.expiresAt - EARLY_REFRESH_MS > Date.now()) return access.token;
  return (await refreshSession()).accessToken;
}

// --- Llamadas ---------------------------------------------------------------

async function request<T>(url: string, method: string, headers: Record<string, string>, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { ...headers, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    if (__DEV__) console.warn('[cloud]', method, url, e);
    throw new ApiError('NETWORK');
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (!res.ok) {
    if (__DEV__) console.warn('[cloud]', method, url, res.status, data?.error?.code, data?.error?.message);
    throw new ApiError(data?.error?.code ?? `HTTP_${res.status}`, res.status);
  }
  return data as T;
}

/** Llamada a sonnemon-auth. `token: true` en las rutas que necesitan al usuario con sesión. */
export async function authRequest<T>(
  method: string,
  path: string,
  body?: unknown,
  opts: { token?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = { 'X-Publishable-Key': cloudConfig.authPublishableKey };
  if (opts.token) headers.Authorization = `Bearer ${await accessToken()}`;
  return request<T>(`${cloudConfig.authUrl}${path}`, method, headers, body);
}

/** Llamada a brote-api como el usuario con sesión. Un token rechazado se renueva y se reintenta una vez. */
export async function apiRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  const call = async () =>
    request<T>(`${cloudConfig.apiUrl}${path}`, method, { Authorization: `Bearer ${await accessToken()}` }, body);
  try {
    return await call();
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 401)) throw e;
    access = null;
    return call();
  }
}

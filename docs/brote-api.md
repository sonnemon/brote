# brote-api — especificación

API de datos de la app **Brote**: metas, registros, ítems de checklist y perfil, con sincronización en la nube.

- **Autenticación: usa [sonnemon-auth](../../sonnemon-auth).** La API no inicia sesión ni guarda contraseñas; recibe el access token de sonnemon-auth y solo acepta los emitidos para la app Brote.
- El usuario es el `sub` del token. Ninguna ruta recibe un `user_id` en la URL ni en el body, y cada usuario solo ve y escribe sus propios datos.

## Convenciones

- JSON, campos en `snake_case`.
- Fechas en ISO 8601 UTC (`"2026-12-14T15:30:00.000Z"`).
- Los **ids los genera el cliente** (UUID v4). El mismo id puede existir en dos usuarios sin chocar.
- **Última escritura gana** según `updated_at`, que es la hora del celular. Si llega una escritura con un `updated_at` más viejo que el guardado, se ignora.
- **Los borrados son suaves**: se guarda `deleted_at`. Así el borrado llega a los otros dispositivos del usuario.
- `synced_at` lo pone el servidor en cada escritura aceptada. El cliente nunca lo envía. Es el cursor para descargar cambios.
- Todas las rutas `/v1/*` requieren `Authorization: Bearer <accessToken>`.

## Tipos

```ts
type UUID = string;
type ISODate = string;

type Direction = 'up' | 'down';
type Frequency = 'daily' | 'weekly' | 'free';

/** Cómo se mide la meta. Todas se reducen a progreso = (actual − inicial) / (objetivo − inicial), entre 0 y 1. */
type GoalKind =
  | 'numeric'    // valor libre (peso, páginas, %, contador)
  | 'checklist'  // 0 → nº de ítems; actual = ítems marcados
  | 'milestone'  // 0 → 1; hecho o no hecho
  | 'composite'; // sin medición propia: promedio ponderado del progreso de sus sub-metas

/** Plantilla de origen. Solo informativa (icono, textos); los datos son los de cualquier meta. */
type GoalTemplate = 'course' | 'book' | 'exam' | null;

type Goal = {
  id: UUID;
  parent_id: UUID | null;      // meta principal; null = cuelga directo del usuario
  kind: GoalKind;
  template: GoalTemplate;
  weight: number;              // peso dentro de su meta principal; > 0, por defecto 1
  name: string;
  direction: Direction;
  unit: string;
  color: string;               // "#RRGGBB"
  icon: string;
  start_value: number;
  target_value: number;
  deadline: ISODate | null;
  frequency: Frequency;
  reminder_weekday: number | null; // 1–7
  reminder_hour: number | null;    // 0–23
  reminder_minute: number | null;  // 0–59
  completed_at: ISODate | null;
  archived_at: ISODate | null;
  created_at: ISODate;
  updated_at: ISODate;
  deleted_at: ISODate | null;
  synced_at: ISODate;          // solo en respuestas
};

type Entry = {
  id: UUID;
  goal_id: UUID;
  value: number;
  note: string | null;
  recorded_at: ISODate;
  created_at: ISODate;
  updated_at: ISODate;
  deleted_at: ISODate | null;
  synced_at: ISODate;          // solo en respuestas
};

/** Ítem de una meta `checklist` (p. ej. un tema del curso). */
type GoalItem = {
  id: UUID;
  goal_id: UUID;
  title: string;
  position: number;            // orden dentro de la checklist
  done_at: ISODate | null;
  created_at: ISODate;
  updated_at: ISODate;
  deleted_at: ISODate | null;
  synced_at: ISODate;          // solo en respuestas
};

type Profile = {
  user_id: UUID;
  email: string;
  display_name: string | null; // nombre de la estrella central de la constelación
  plus_until: ISODate | null;  // "9999-12-31T00:00:00.000Z" = Plus de por vida
  created_at: ISODate;
};

/** Lo que envía el cliente: el recurso sin `synced_at`. */
type GoalInput = Omit<Goal, 'synced_at'>;
type EntryInput = Omit<Entry, 'synced_at'>;
type GoalItemInput = Omit<GoalItem, 'synced_at'>;

type Page<T> = { data: T[]; next_cursor: string | null };

type ApiError = {
  error: {
    code: string;
    message: string;              // en español
    issues?: { path: string; message: string }[]; // solo en validation_error
  };
};
```

### Reglas de negocio que valida la API

- `name` y `unit` no vacíos.
- `kind = 'numeric'`: `direction = 'up'` ⇒ `target_value > start_value`; `'down'` ⇒ `target_value < start_value`.
- `kind = 'milestone'`: `start_value = 0`, `target_value = 1`, `direction = 'up'`.
- `kind = 'checklist'`: `start_value = 0`, `direction = 'up'`.
- `kind = 'composite'`: no acepta `entries` ni `goal_items`.
- `parent_id`, si existe, apunta a una meta **del mismo usuario** con `kind = 'composite'`, y no puede formar ciclos.
- `goal_items` solo cuelgan de metas `checklist`; `entries`, de metas que no sean `composite`.
- `weight > 0`.

## Endpoints

### Público

| Método | Ruta | Respuesta |
|---|---|---|
| GET | `/health` | `{ ok: true }` |

### Perfil

| Método | Ruta | Body | Respuesta |
|---|---|---|---|
| GET | `/v1/me` | — | `Profile` |
| PATCH | `/v1/me` | `{ display_name: string \| null }` | `Profile` |
| DELETE | `/v1/me` | — | `{ deleted: { goals: number; entries: number; goal_items: number } }` |

- El perfil existe desde la primera llamada autenticada (no hay registro aparte).
- `DELETE /v1/me` borra **definitivamente** todos los datos del usuario en esta API. Exige que la sesión siga activa en sonnemon-auth (un token de una sesión cerrada no sirve, aunque no haya expirado). La app luego borra la cuenta en sonnemon-auth.

### Metas

| Método | Ruta | Body | Respuesta |
|---|---|---|---|
| GET | `/v1/goals?parent_id=&archived=&limit=&cursor=` | — | `Page<Goal>` |
| POST | `/v1/goals` | `GoalInput` | `201 Goal` |
| GET | `/v1/goals/:id` | — | `Goal` |
| PATCH | `/v1/goals/:id` | `Partial<GoalInput>` con `updated_at` obligatorio | `Goal` |
| DELETE | `/v1/goals/:id` | — | `204` |
| GET | `/v1/goals/:id/children` | — | `Goal[]` |

- `GET /v1/goals` lista solo metas vivas (`deleted_at = null`). `parent_id=root` filtra las que no tienen meta principal.
- `POST` con un id que ya existe: `409 already_exists`.
- `PATCH` con un `updated_at` más viejo que el guardado: `409 conflict`.
- `DELETE` de una meta borra también (suave) sus registros, sus ítems y sus sub-metas.

### Registros

| Método | Ruta | Body | Respuesta |
|---|---|---|---|
| GET | `/v1/goals/:id/entries?limit=&cursor=` | — | `Page<Entry>` (más reciente primero por `recorded_at`) |
| POST | `/v1/entries` | `EntryInput` | `201 Entry` |
| PATCH | `/v1/entries/:id` | `Partial<EntryInput>` con `updated_at` obligatorio | `Entry` |
| DELETE | `/v1/entries/:id` | — | `204` |

### Ítems de checklist

| Método | Ruta | Body | Respuesta |
|---|---|---|---|
| GET | `/v1/goals/:id/items` | — | `GoalItem[]` (por `position`) |
| POST | `/v1/goal-items` | `GoalItemInput` | `201 GoalItem` |
| PATCH | `/v1/goal-items/:id` | `Partial<GoalItemInput>` con `updated_at` obligatorio | `GoalItem` |
| DELETE | `/v1/goal-items/:id` | — | `204` |

### Sincronización (la usa la app)

La app trabaja sin conexión y sincroniza por lotes. Estos dos endpoints son los que usa a diario; los de arriba existen para otros clientes y para pruebas.

| Método | Ruta | Body / Query | Respuesta |
|---|---|---|---|
| POST | `/v1/sync/push` | `SyncPush` | `SyncPushResult` |
| GET | `/v1/sync/pull?table=&since=&cursor=&limit=` | ver abajo | `SyncPull` |

```ts
type SyncTable = 'goals' | 'entries' | 'goal_items';

/** Filas completas (incluidos los borrados). Máx. 500 filas en total por llamada. */
type SyncPush = {
  goals?: GoalInput[];
  entries?: EntryInput[];
  goal_items?: GoalItemInput[];
};

type SyncPushResult = {
  applied: number;   // filas guardadas
  skipped: number;   // filas ignoradas por tener un updated_at más viejo
};

// Query de pull:
//   table:  SyncTable
//   since:  ISODate | omitido  → filas con synced_at > since (omitido = todo)
//   cursor: string | omitido   → página siguiente de la misma consulta
//   limit:  1–1000, por defecto 500
type SyncPull = {
  page: (Goal | Entry | GoalItem)[]; // de la tabla pedida, incluye borrados, por synced_at ascendente
  is_done: boolean;
  next_cursor: string | null;
  max_synced_at: ISODate | null;     // el cliente lo guarda como `since` de la próxima vez
};
```

- En un mismo push, las metas se aplican antes que los registros y los ítems, y una meta principal antes que sus sub-metas.
- Una fila cuyo padre no existe para ese usuario se rechaza con `400 validation_error` (indicando cuál).

### Webhook de RevenueCat

| Método | Ruta | Auth | Respuesta |
|---|---|---|---|
| POST | `/webhooks/revenuecat` | `Authorization: <secreto compartido con RevenueCat>` | `200 { ok: true }` |

Mantiene `profiles.plus_until` al día. `app_user_id` es el `sub` de sonnemon-auth.

| Evento | Efecto en `plus_until` |
|---|---|
| `INITIAL_PURCHASE`, `RENEWAL`, `UNCANCELLATION`, `PRODUCT_CHANGE` | fecha de vencimiento del entitlement |
| `NON_RENEWING_PURCHASE` (Plus de por vida) | `9999-12-31T00:00:00.000Z` |
| `EXPIRATION` | `null` |
| `TRANSFER` | pasa de los usuarios de origen al de destino |
| `CANCELLATION`, `BILLING_ISSUE`, otros | sin cambios |

- Ids anónimos de RevenueCat (`$RCAnonymousID:…`): se ignoran.
- Si el usuario aún no tiene perfil, se crea.
- El mismo evento (por su `id`) se aplica una sola vez.
- Secreto incorrecto o ausente: `401`.

## Errores

Siempre con la forma `ApiError`.

| Status | `code` |
|---|---|
| 400 | `validation_error`, `invalid_json`, `bad_request` |
| 401 | `unauthorized` (sin token, token inválido, vencido, de otra app o de una sesión cerrada) |
| 404 | `not_found` (no existe, está borrado o es de otro usuario) |
| 409 | `already_exists`, `conflict` |
| 413 | `payload_too_large` |
| 429 | `rate_limited` |
| 503 | `auth_unavailable` (sonnemon-auth no responde) |
| 500 | `internal_error` |

## Fuera de alcance

- Enlaces cruzados entre metas (`goal_links`) para la constelación: llegarán en una versión posterior.
- Recordatorios: se programan en el celular; la API solo guarda la configuración en la meta.

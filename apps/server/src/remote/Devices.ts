import {
  DEVICE_LIMIT,
  DeviceError,
  DevicePermission,
  type Device,
  type DeviceId,
  type DeviceRefusalReason,
  type IsoDateTime,
  type RpcAccess,
} from "@kinglet/contracts";
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Layer,
  Option,
  Result,
  Schema,
  Semaphore,
  SubscriptionRef,
} from "effect";
import { SqlClient } from "effect/sql";
import * as NodeCrypto from "node:crypto";
import { ServerConfig } from "../config/ServerConfig.ts";

export const DEVICE_COOKIE = "__Host-kinglet-device";

const DAY_MS = 86_400_000;
export const DEVICE_IDLE_LIMIT_MS = 90 * DAY_MS;
export const DEVICE_RENEW_AFTER_MS = 30 * DAY_MS;
export const DEVICE_COOKIE_MAX_AGE_SECONDS = 400 * 86_400;
export const PREVIOUS_SECRET_GRACE: Duration.Input = "60 seconds";
const LAST_USE_INTERVAL_MS = 60_000;

interface Row {
  readonly id: string;
  readonly name: string;
  readonly permissions: string;
  readonly user_agent: string;
  readonly login: string | null;
  readonly session_issued_at: string | null;
  readonly created_at: string;
  readonly collected_at: string | null;
  readonly last_used_at: string | null;
}

export interface NewDevice {
  readonly name: string;
  readonly userAgent: string;
  readonly login: string | null;
  readonly assistant: boolean;
}

export interface DeviceGrant {
  readonly device: Device;
  readonly renew: boolean;
  readonly previous: boolean;
}

export class PreviousSecretGrace extends Context.Reference<Duration.Input>(
  "kinglet/remote/PreviousSecretGrace",
  { defaultValue: () => PREVIOUS_SECRET_GRACE },
) {}

export interface IssuedSession {
  readonly device: Device;
  readonly secret: string;
}

export interface DeviceSocket {
  readonly deviceId: DeviceId;
  readonly name: string;
  readonly permissions: ReadonlyArray<DevicePermission>;
  readonly closed: Deferred.Deferred<void>;
}

export type SocketRefusal = "signedOut" | "permission";

const decodePermissions = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(DevicePermission)),
);

const permissionsFor = (assistant: boolean): ReadonlyArray<DevicePermission> =>
  assistant ? ["mail", "assistant"] : ["mail"];

const toDevice = (row: Row): Device => ({
  id: row.id as DeviceId,
  name: row.name,
  permissions: Option.getOrElse(
    decodePermissions(row.permissions),
    (): ReadonlyArray<DevicePermission> => [],
  ),
  userAgent: row.user_agent,
  login: row.login,
  pairedAt: row.created_at as IsoDateTime,
  collectedAt: row.collected_at as IsoDateTime | null,
  lastUsedAt: row.last_used_at as IsoDateTime | null,
});

export const hashSecret = (secret: string) =>
  NodeCrypto.createHash("sha256").update(secret).digest("hex");

export const newSecret = () => NodeCrypto.randomBytes(32).toString("base64url");

const iso = (ms: number) => new Date(ms).toISOString() as IsoDateTime;

const samePermissions = (a: ReadonlyArray<DevicePermission>, b: ReadonlyArray<DevicePermission>) =>
  a.length === b.length && a.every((permission) => b.includes(permission));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const config = yield* ServerConfig;
  const instance = config.environment.instance;
  const previousGraceMs = Duration.toMillis(yield* PreviousSecretGrace);

  if (instance !== null) {
    yield* Effect.ignore(sql`DELETE FROM devices WHERE instance <> ${instance}`);
  }

  const columns = sql.literal(
    "id, name, permissions, user_agent, login, session_issued_at, created_at, collected_at, last_used_at",
  );

  const purgeIdle = Effect.gen(function* () {
    if (instance === null) return;
    const cutoff = iso((yield* Clock.currentTimeMillis) - DEVICE_IDLE_LIMIT_MS);
    yield* sql`
      DELETE FROM devices
      WHERE instance = ${instance} AND collected_at IS NOT NULL
        AND COALESCE(last_used_at, collected_at) <= ${cutoff}
    `;
  }).pipe(Effect.orDie);

  const rows = Effect.gen(function* () {
    if (instance === null) return [];
    yield* purgeIdle;
    return yield* sql<Row>`
      SELECT ${columns} FROM devices WHERE instance = ${instance} ORDER BY created_at, id
    `;
  }).pipe(Effect.orDie);

  const list = Effect.map(rows, (found) => found.map(toDevice));

  const initial = yield* list;
  const state = yield* SubscriptionRef.make<ReadonlyArray<Device>>(initial);
  const refreshLock = Semaphore.makeUnsafe(1);
  let live = new Map(initial.map((device) => [device.id, device]));
  const sockets = new Set<DeviceSocket>();

  const takeSockets = (stale: (socket: DeviceSocket) => boolean) => {
    const taken = [...sockets].filter(stale);
    for (const socket of taken) sockets.delete(socket);
    return taken;
  };

  const closeSockets = (taken: ReadonlyArray<DeviceSocket>) =>
    Effect.forEach(taken, (socket) => Deferred.succeed(socket.closed, undefined), {
      discard: true,
    });

  const dropDevice = (id: DeviceId) =>
    Effect.suspend(() => {
      live.delete(id);
      return closeSockets(takeSockets((socket) => socket.deviceId === id));
    });

  const refresh = refreshLock.withPermits(1)(
    Effect.gen(function* () {
      const devices = yield* list;
      const stale = yield* Effect.sync(() => {
        live = new Map(devices.map((device) => [device.id, device]));
        return takeSockets((socket) => {
          const device = live.get(socket.deviceId);
          return device === undefined || !samePermissions(device.permissions, socket.permissions);
        });
      });
      yield* SubscriptionRef.set(state, devices);
      yield* closeSockets(stale);
    }),
  );

  const bindSocket = (id: DeviceId) =>
    Effect.sync(() => {
      const device = live.get(id);
      if (device === undefined) return Option.none<DeviceSocket>();
      const socket: DeviceSocket = {
        deviceId: id,
        name: device.name,
        permissions: device.permissions,
        closed: Deferred.makeUnsafe<void>(),
      };
      sockets.add(socket);
      return Option.some(socket);
    });

  const releaseSocket = (socket: DeviceSocket) =>
    Effect.sync(() => {
      sockets.delete(socket);
    });

  const checkSocket = (socket: DeviceSocket, access: RpcAccess) =>
    Effect.sync((): SocketRefusal | null => {
      if (!sockets.has(socket)) return "signedOut";
      const device = live.get(socket.deviceId);
      if (device === undefined) return "signedOut";
      if (access === "local") return "permission";
      return device.permissions.includes(access) && socket.permissions.includes(access)
        ? null
        : "permission";
    });

  const closeAllSockets = Effect.suspend(() => closeSockets(takeSockets(() => true)));

  const openSockets = (id: DeviceId) =>
    Effect.sync(() => [...sockets].filter((socket) => socket.deviceId === id).length);

  const byId = (id: DeviceId) =>
    sql<Row>`SELECT ${columns} FROM devices WHERE id = ${id} AND instance = ${instance}`.pipe(
      Effect.map((found) => Option.fromNullishOr(found[0])),
      Effect.orDie,
    );

  const notFound = new DeviceError({
    reason: "notFound",
    message: "This device is no longer linked.",
  });

  const create = Effect.fn("Devices.create")(function* (input: NewDevice) {
    if (instance === null) {
      return yield* new DeviceError({
        reason: "unavailable",
        message: "Remote access is not available on this computer.",
      });
    }
    yield* purgeIdle;
    const id = NodeCrypto.randomUUID() as DeviceId;
    const at = iso(yield* Clock.currentTimeMillis);
    const created = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const counted = yield* sql<{ readonly n: number }>`
            SELECT count(*) AS n FROM devices WHERE instance = ${instance}
          `;
          if ((counted[0]?.n ?? 0) >= DEVICE_LIMIT) return false;
          yield* sql`INSERT INTO devices ${sql.insert({
            id,
            instance,
            name: input.name,
            permissions: JSON.stringify(permissionsFor(input.assistant)),
            user_agent: input.userAgent,
            login: input.login,
            session_hash: null,
            session_issued_at: null,
            created_at: at,
            collected_at: null,
            last_used_at: null,
          })}`;
          return true;
        }),
      )
      .pipe(Effect.orDie);
    if (!created) {
      return yield* new DeviceError({
        reason: "limit",
        message: `There are already ${DEVICE_LIMIT} linked devices. Revoke one first.`,
      });
    }
    yield* refresh;
    const row = yield* byId(id);
    return yield* Option.match(row, {
      onNone: () => Effect.fail(notFound),
      onSome: (found) => Effect.succeed(toDevice(found)),
    });
  });

  const collect = Effect.fn("Devices.collect")(function* (id: DeviceId) {
    const secret = newSecret();
    const at = iso(yield* Clock.currentTimeMillis);
    const updated = yield* sql<Row>`
      UPDATE devices
      SET session_hash = ${hashSecret(secret)}, session_issued_at = ${at}, collected_at = ${at},
        last_used_at = ${at}
      WHERE id = ${id} AND instance = ${instance} AND collected_at IS NULL
      RETURNING ${columns}
    `.pipe(Effect.orDie);
    const row = updated[0];
    if (row === undefined) return Option.none<IssuedSession>();
    yield* refresh;
    return Option.some<IssuedSession>({ device: toDevice(row), secret });
  });

  const authenticate = Effect.fn("Devices.authenticate")(function* (
    secret: string | undefined,
    login: string | undefined,
  ) {
    const signedOut = Result.fail<DeviceRefusalReason>("signedOut");
    if (instance === null || secret === undefined || secret === "") return signedOut;
    const hash = hashSecret(secret);
    const found = yield* sql<Row & { readonly previous: number }>`
      SELECT ${columns}, session_hash IS NOT ${hash} AS previous FROM devices
      WHERE (session_hash = ${hash} OR previous_session_hash = ${hash}) AND instance = ${instance}
    `.pipe(Effect.orDie);
    const row = found[0];
    if (row === undefined || row.collected_at === null) return signedOut;
    const now = yield* Clock.currentTimeMillis;
    const lastUse = Date.parse(row.last_used_at ?? row.collected_at);
    if (now - lastUse >= DEVICE_IDLE_LIMIT_MS) {
      yield* sql`DELETE FROM devices WHERE id = ${row.id}`.pipe(Effect.orDie);
      yield* refresh;
      return signedOut;
    }
    if (row.login !== null && login !== row.login) return signedOut;
    const previous = row.previous !== 0;
    const issuedAt = Date.parse(row.session_issued_at ?? row.collected_at);
    if (previous && now - issuedAt >= previousGraceMs) {
      return Result.fail<DeviceRefusalReason>("replaced");
    }
    let current: Row = row;
    if (row.last_used_at === null || now - Date.parse(row.last_used_at) >= LAST_USE_INTERVAL_MS) {
      const at = iso(now);
      yield* sql`UPDATE devices SET last_used_at = ${at} WHERE id = ${row.id}`.pipe(Effect.orDie);
      current = { ...row, last_used_at: at };
      yield* refresh;
    }
    return Result.succeed<DeviceGrant>({
      device: toDevice(current),
      renew: !previous && now - issuedAt >= DEVICE_RENEW_AFTER_MS,
      previous,
    });
  });

  const renew = Effect.fn("Devices.renew")(function* (id: DeviceId, presented: string) {
    const secret = newSecret();
    const at = iso(yield* Clock.currentTimeMillis);
    const updated = yield* sql<Row>`
      UPDATE devices
      SET previous_session_hash = session_hash, session_hash = ${hashSecret(secret)},
        session_issued_at = ${at}
      WHERE id = ${id} AND instance = ${instance} AND collected_at IS NOT NULL
        AND session_hash = ${hashSecret(presented)}
      RETURNING ${columns}
    `.pipe(Effect.orDie);
    const row = updated[0];
    return row === undefined
      ? Option.none<IssuedSession>()
      : Option.some<IssuedSession>({ device: toDevice(row), secret });
  });

  const revoke = Effect.fn("Devices.revoke")(function* (id: DeviceId) {
    yield* dropDevice(id);
    yield* sql`DELETE FROM devices WHERE id = ${id}`.pipe(Effect.orDie);
    yield* refresh;
  });

  const removeUncollected = Effect.fn("Devices.removeUncollected")(function* (id: DeviceId) {
    yield* sql`DELETE FROM devices WHERE id = ${id} AND collected_at IS NULL`.pipe(Effect.orDie);
    yield* refresh;
  });

  const setAssistant = Effect.fn("Devices.setAssistant")(function* (
    id: DeviceId,
    assistant: boolean,
  ) {
    yield* closeSockets(yield* Effect.sync(() => takeSockets((socket) => socket.deviceId === id)));
    const updated = yield* sql<Row>`
      UPDATE devices SET permissions = ${JSON.stringify(permissionsFor(assistant))}
      WHERE id = ${id} AND instance = ${instance}
      RETURNING ${columns}
    `.pipe(Effect.orDie);
    const row = updated[0];
    if (row === undefined) return yield* notFound;
    yield* refresh;
    return toDevice(row);
  });

  return {
    list,
    changes: SubscriptionRef.changes(state),
    create,
    collect,
    authenticate,
    renew,
    revoke,
    removeUncollected,
    setAssistant,
    bindSocket,
    releaseSocket,
    checkSocket,
    closeAllSockets,
    openSockets,
  };
});

export class Devices extends Context.Service<Devices, Effect.Success<typeof make>>()(
  "kinglet/remote/Devices",
) {
  static readonly layer = Layer.effect(Devices, make);
}

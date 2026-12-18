import { createConnection } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { drainMs, protocol, socketPath, type Profile } from "../../host/profile.ts";
import { lastAttempt } from "../../host/failures.ts";
import { lineSplitter } from "./serverOutput.ts";

export interface HostConnection {
  url: string;
  signInUrl: string;
  alive: () => boolean;
  onLost: (handler: () => void) => void;
  detach: () => void;
  stop: () => Promise<void>;
}

export class HostMismatch extends Error {
  constructor() {
    super("The background host runs a different Kinglet build. Restart it to continue.");
  }
}

export const permittedRequest = (url: string, active: string | null) => {
  const target = new URL(url);
  if (target.hostname !== "127.0.0.1") return true;
  if (target.protocol === "ws:") target.protocol = "http:";
  return target.origin === active;
};

export function parseLink(link: unknown) {
  if (
    typeof link !== "string" ||
    !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/sign-in#key=[\w-]{43}$/.test(link)
  )
    throw new Error("Invalid sign-in response from the host.");
  const origin = new URL(link).origin;
  if (!link.startsWith(origin + "/")) throw new Error("Invalid host port.");
  return { url: origin, signInUrl: link };
}

const connect = (
  profile: Profile,
  version: string,
  progress: (stage: string) => void,
  timeout: number,
) =>
  new Promise<HostConnection | null>((resolve, reject) => {
    const socket = createConnection(socketPath(profile));
    let attached = false;
    let requested = false;
    let closed = false;
    let stage = "Connecting";
    let lost: (() => void) | undefined;
    let finish: (() => void) | undefined;
    const fail = (error: unknown) => {
      socket.destroy();
      reject(error);
    };
    socket.setTimeout(timeout, () =>
      fail(new Error("Host has not progressed beyond " + stage + ". Retry to keep waiting.")),
    );
    socket.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ECONNREFUSED") resolve(null);
      else fail(error);
    });
    socket.once("close", () => {
      closed = true;
      finish?.();
      if (attached) lost?.();
      else reject(new Error("Host disconnected during startup."));
    });
    socket.on(
      "data",
      lineSplitter((line) => {
        try {
          const message = JSON.parse(line);
          if (requested) {
            const info = parseLink(message.link);
            attached = true;
            socket.setTimeout(0);
            resolve({
              ...info,
              alive: () => !closed && !socket.destroyed,
              onLost: (handler) => {
                lost = handler;
                if (closed) handler();
              },
              detach: () => {
                lost = undefined;
                socket.destroy();
              },
              stop: () =>
                new Promise<void>((done, failed) => {
                  if (closed) return done();
                  const timer = setTimeout(
                    () => failed(new Error("The host has not stopped. Retry before continuing.")),
                    drainMs,
                  );
                  finish = () => {
                    clearTimeout(timer);
                    done();
                  };
                  socket.write("stop\n");
                }),
            });
            return;
          }
          if (message.id !== profile.id)
            throw new Error(
              "The background host serves another profile. Turn off background operation and restart the host.",
            );
          if (message.version !== version || message.protocol !== protocol)
            throw new HostMismatch();
          if (!["Starting", "Opening database", "Ready"].includes(message.stage))
            throw new Error("Invalid host status.");
          stage = message.stage;
          progress(stage);
          if (stage === "Ready") {
            requested = true;
            socket.write("attach\n");
          }
        } catch (error) {
          fail(error instanceof SyntaxError ? new Error("Invalid host response.") : error);
        }
      }),
    );
  });

export async function attachHost(
  profile: Profile,
  version: string,
  progress: (stage: string) => void,
  timeout = 15_000,
) {
  const since = Date.now();
  const deadline = since + timeout;
  do {
    const connection = await connect(profile, version, progress, timeout);
    if (connection) return connection;
    const failure = lastAttempt(profile.id);
    if (
      failure &&
      failure.reason !== "Starting" &&
      (failure.count >= 3 || Date.parse(failure.at) >= since)
    )
      throw new Error(
        failure.reason +
          " at " +
          failure.at +
          (failure.count >= 3 ? ". Automatic retries stopped." : ""),
      );
    await delay(200);
  } while (Date.now() < deadline);
  throw new Error("Waiting for the host. Check that the selected profile is free, then retry.");
}

export const stopHost = (profile: Profile) =>
  new Promise<void>((resolve, reject) => {
    const socket = createConnection(socketPath(profile));
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("The background host has not stopped. Retry before continuing."));
    }, drainMs);
    socket.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (error.code === "ENOENT" || error.code === "ECONNREFUSED") resolve();
      else reject(error);
    });
    socket.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.on("data", () => undefined);
    socket.write("stop\n");
  });

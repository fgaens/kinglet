import { utilityProcess, type UtilityProcess } from "electron";

export interface ServerOptions {
  readonly entry: string;
  readonly host: string;
  readonly port: number;
  readonly webDist: string;
  readonly path: string;
}

export interface RunningServer {
  readonly url: string;
  readonly recentOutput: () => string;
  readonly onUnexpectedExit: (listener: (code: number) => void) => void;
  readonly stop: (timeoutMs?: number) => Promise<void>;
}

const outputLimit = 200;

export const serverEnv = (options: ServerOptions, base: NodeJS.ProcessEnv) => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !key.startsWith("ELECTRON_")) env[key] = value;
  }
  return {
    ...env,
    PATH: options.path,
    KINGLET_HOST: options.host,
    KINGLET_PORT: String(options.port),
    KINGLET_WEB_DIST: options.webDist,
  };
};

const waitForHttp = async (url: string, child: UtilityProcess, timeoutMs: number) => {
  const deadline = Date.now() + timeoutMs;
  let exited: number | null = null;
  child.once("exit", (code) => (exited = code));
  while (Date.now() < deadline) {
    if (exited !== null) throw new Error(`Kinglet server exited with code ${exited}`);
    const ready = await fetch(url, { signal: AbortSignal.timeout(1_000) }).then(
      (response) => response.ok,
      () => false,
    );
    if (ready && exited === null) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  if (exited !== null) throw new Error(`Kinglet server exited with code ${exited}`);
  throw new Error(`Kinglet server did not answer on ${url} within ${timeoutMs / 1000}s`);
};

export const startServer = async (options: ServerOptions, timeoutMs = 30_000) => {
  const lines: Array<string> = [];
  const collect = (chunk: Buffer) => {
    for (const line of chunk.toString().split("\n")) {
      if (line.trim() === "") continue;
      lines.push(line);
      process.stdout.write(`[server] ${line}\n`);
    }
    if (lines.length > outputLimit) lines.splice(0, lines.length - outputLimit);
  };
  const child = utilityProcess.fork(options.entry, [], {
    serviceName: "Kinglet Server",
    stdio: "pipe",
    env: serverEnv(options, process.env),
  });
  child.stdout?.on("data", collect);
  child.stderr?.on("data", collect);

  let stopping = false;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  const url = `http://${options.host}:${options.port}`;

  const stop = async (stopTimeoutMs = 5_000) => {
    if (child.pid === undefined) return;
    stopping = true;
    const pid = child.pid;
    child.kill();
    const timedOut = await Promise.race([
      exited.then(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(true), stopTimeoutMs)),
    ]);
    if (timedOut) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        return;
      }
      await exited;
    }
  };

  try {
    await waitForHttp(`${url}/`, child, timeoutMs);
  } catch (error) {
    await stop(1_000);
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), {
      output: lines.join("\n"),
    });
  }

  const server: RunningServer = {
    url,
    recentOutput: () => lines.join("\n"),
    onUnexpectedExit: (listener) => {
      child.once("exit", (code) => {
        if (!stopping) listener(code);
      });
    },
    stop,
  };
  return server;
};

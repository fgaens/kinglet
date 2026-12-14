import { spawn, type ChildProcess } from "node:child_process";

type Json = unknown;

export interface CodexRpcHandlers {
  readonly onNotification: (method: string, params: Json) => void;
  readonly onRequest: (method: string, params: Json) => Promise<Json>;
  readonly onExit: (message: string) => void;
}

export class CodexRpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export class CodexRpc {
  private readonly child: ChildProcess;
  private readonly pending = new Map<
    number,
    { resolve: (value: Json) => void; reject: (error: Error) => void }
  >();
  private nextId = 1;
  private buffer = "";
  private closed = false;
  private stderr = "";

  constructor(
    command: string,
    args: ReadonlyArray<string>,
    cwd: string,
    handlers: CodexRpcHandlers,
  ) {
    this.child = spawn(command, [...args], {
      cwd,
      env: { ...process.env, CODEX_INTERNAL_ORIGINATOR_OVERRIDE: "kinglet" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child.stdout?.setEncoding("utf8");
    this.child.stdout?.on("data", (chunk: string) => this.read(chunk, handlers));
    this.child.stdin?.on("error", () => undefined);
    this.child.stderr?.setEncoding("utf8");
    this.child.stderr?.on("data", (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-4_000);
    });
    const exit = (message: string) => {
      if (this.closed) return;
      this.closed = true;
      for (const entry of this.pending.values()) entry.reject(new CodexRpcError(-1, message));
      this.pending.clear();
      handlers.onExit(message);
    };
    this.child.on("error", (error) => exit(`Could not start Codex: ${error.message}`));
    this.child.on("exit", (code) =>
      exit(
        `Codex exited (${code ?? "signal"})${this.stderr.trim() === "" ? "" : `: ${this.stderr.trim().split("\n").at(-1)}`}`,
      ),
    );
  }

  private write(message: Json) {
    if (this.closed) return;
    this.child.stdin?.write(`${JSON.stringify(message)}\n`);
  }

  private read(chunk: string, handlers: CodexRpcHandlers) {
    this.buffer += chunk;
    let newline = this.buffer.indexOf("\n");
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      newline = this.buffer.indexOf("\n");
      if (line === "") continue;
      let message: {
        id?: number | string;
        method?: string;
        params?: Json;
        result?: Json;
        error?: { code?: number; message?: string };
      };
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (message.method !== undefined && message.id !== undefined) {
        const id = message.id;
        handlers
          .onRequest(message.method, message.params)
          .then((result) => this.write({ id, result }))
          .catch((error: unknown) =>
            this.write({
              id,
              error: {
                code: error instanceof CodexRpcError ? error.code : -32603,
                message: error instanceof Error ? error.message : "Request failed",
              },
            }),
          );
      } else if (message.method !== undefined) {
        handlers.onNotification(message.method, message.params);
      } else if (typeof message.id === "number") {
        const entry = this.pending.get(message.id);
        if (entry === undefined) continue;
        this.pending.delete(message.id);
        if (message.error !== undefined) {
          entry.reject(
            new CodexRpcError(message.error.code ?? -32603, message.error.message ?? "Codex error"),
          );
        } else {
          entry.resolve(message.result);
        }
      }
    }
  }

  request(method: string, params: Json): Promise<Json> {
    if (this.closed) return Promise.reject(new CodexRpcError(-1, "Codex is not running"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params?: Json) {
    this.write(params === undefined ? { method } : { method, params });
  }

  close() {
    if (!this.closed) {
      this.closed = true;
      for (const entry of this.pending.values()) {
        entry.reject(new CodexRpcError(-1, "Codex was stopped"));
      }
      this.pending.clear();
    }
    this.child.stdin?.end();
    this.child.kill();
  }
}

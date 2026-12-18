import { Effect } from "effect";
import { execFile } from "node:child_process";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";

export interface CommandResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export const findExecutable = (name: string, override: string | undefined) =>
  Effect.sync(() => {
    if (override !== undefined && override !== "")
      return NodeFs.existsSync(override) ? override : null;
    for (const dir of (process.env["PATH"] ?? "").split(NodePath.delimiter)) {
      if (dir === "") continue;
      const candidate = NodePath.join(dir, name);
      try {
        NodeFs.accessSync(candidate, NodeFs.constants.X_OK);
        return candidate;
      } catch {
        continue;
      }
    }
    return null;
  });

export const runCommand = (file: string, args: ReadonlyArray<string>, timeoutMs = 10_000) =>
  Effect.callback<CommandResult>((resume) => {
    const child = execFile(
      file,
      [...args],
      { timeout: timeoutMs, encoding: "utf8" },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
        resume(Effect.succeed({ code, stdout, stderr }));
      },
    );
    return Effect.sync(() => {
      child.kill();
    });
  });

export const firstVersion = (output: string) => /\d+\.\d+\.\d+[\w.-]*/.exec(output)?.[0] ?? null;

export const STATUS_TTL_MS = 30_000;

export const cached = <A>(ttlMs: number, effect: Effect.Effect<A>) => {
  let value: { readonly at: number; readonly result: A } | null = null;
  return Effect.suspend(() => {
    if (value !== null && Date.now() - value.at < ttlMs) return Effect.succeed(value.result);
    return effect.pipe(
      Effect.tap((result) => Effect.sync(() => (value = { at: Date.now(), result }))),
    );
  });
};

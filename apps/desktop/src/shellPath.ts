import { execFile } from "node:child_process";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";

const marker = "__KINGLET_PATH__";

export const pathProbeCommand = `printf '${marker}%s${marker}' "$PATH"`;

export const parseProbeOutput = (output: string): string | null => {
  const start = output.indexOf(marker);
  if (start === -1) return null;
  const end = output.indexOf(marker, start + marker.length);
  if (end === -1) return null;
  const value = output.slice(start + marker.length, end).trim();
  return value === "" ? null : value;
};

export const mergePath = (...lists: ReadonlyArray<string | null | undefined>): string => {
  const seen = new Set<string>();
  for (const list of lists) {
    if (list === null || list === undefined) continue;
    for (const entry of list.split(NodePath.delimiter)) {
      if (entry !== "") seen.add(entry);
    }
  }
  return [...seen].join(NodePath.delimiter);
};

export const fallbackDirs = (home: string) =>
  ["/opt/homebrew/bin", "/usr/local/bin", NodePath.join(home, ".local", "bin")].join(
    NodePath.delimiter,
  );

const loginShell = () => {
  const fromEnv = process.env["SHELL"];
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  try {
    return NodeOs.userInfo().shell ?? "/bin/zsh";
  } catch {
    return "/bin/zsh";
  }
};

const probeLoginShell = (timeoutMs: number) =>
  new Promise<string | null>((resolve) => {
    const probe = execFile(
      loginShell(),
      ["-ilc", pathProbeCommand],
      { timeout: timeoutMs, encoding: "utf8", env: { ...process.env, TERM: "dumb" } },
      (_error, stdout) => resolve(parseProbeOutput(stdout ?? "")),
    );
    probe.stdin?.end();
  });

export const resolveLoginShellPath = async (timeoutMs = 5_000) =>
  mergePath(await probeLoginShell(timeoutMs), process.env["PATH"], fallbackDirs(NodeOs.homedir()));

import { spawn, type ChildProcess } from "node:child_process";
import * as NodePath from "node:path";

const root = NodePath.resolve(import.meta.dirname, "..");
const env = {
  ...process.env,
  KINGLET_HOME: process.env.KINGLET_HOME ?? NodePath.join(root, ".kinglet-dev"),
};

const webPort = process.env.KINGLET_WEB_PORT ?? "5173";
const throughWebServer = (line: string) =>
  line.replace(/http:\/\/[^\s"/]+(\/sign-in\?key=)/, `http://localhost:${webPort}$1`);

const run = (name: string, color: number, cwd: string, args: ReadonlyArray<string>) => {
  const child = spawn("pnpm", args, {
    cwd: NodePath.join(root, cwd),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const prefix = `\u001b[${color}m${name.padEnd(6)}\u001b[0m `;
  const pipe = (stream: NodeJS.ReadableStream, out: NodeJS.WriteStream) => {
    let buffer = "";
    stream.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) out.write(`${prefix}${throughWebServer(line)}\n`);
    });
  };
  if (child.stdout) pipe(child.stdout, process.stdout);
  if (child.stderr) pipe(child.stderr, process.stderr);
  return child;
};

const children: Array<ChildProcess> = [
  run("server", 35, "apps/server", ["run", "dev"]),
  run("web", 36, "apps/web", ["run", "dev"]),
];

const stop = () => {
  for (const child of children) child.kill("SIGTERM");
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const child of children) child.on("exit", (code) => code !== 0 && code !== null && stop());

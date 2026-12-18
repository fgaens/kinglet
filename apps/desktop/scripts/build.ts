import { build } from "esbuild";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import packageJson from "../package.json" with { type: "json" };
import { googleClient } from "./googleClient.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const distDir = NodePath.join(root, "dist");
const appDir = NodePath.join(distDir, "app");
const webSource = NodePath.resolve(root, "../web/dist");
const webTarget = NodePath.join(distDir, "web");
const target = "node24";
const google = googleClient(process.env);

if (!NodeFs.existsSync(NodePath.join(webSource, "index.html"))) {
  throw new Error(`Missing web build at ${webSource}; run pnpm --filter @kinglet/web build first`);
}

NodeFs.rmSync(distDir, { recursive: true, force: true });
NodeFs.mkdirSync(appDir, { recursive: true });

await build({
  entryPoints: [NodePath.join(root, "src/main.ts")],
  outfile: NodePath.join(appDir, "main.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target,
  external: ["electron"],
  logLevel: "warning",
});

for (const [entry, outfile] of [
  ["bin", NodePath.join(appDir, "server", "server.mjs")],
  ["managed", NodePath.join(distDir, "managed.mjs")],
] as const)
  await build({
    entryPoints: [NodePath.resolve(root, "../server/src/" + entry + ".ts")],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target,
    define: google.define,
    banner: {
      js: 'import { createRequire as __kingletCreateRequire } from "node:module"; const require = __kingletCreateRequire(import.meta.url);',
    },
    logLevel: "warning",
  });

NodeFs.writeFileSync(
  NodePath.join(appDir, "package.json"),
  `${JSON.stringify(
    {
      name: "kinglet",
      productName: "Kinglet",
      version: packageJson.version,
      description: "An AI-native mail client",
      license: packageJson.license,
      main: "main.cjs",
    },
    null,
    2,
  )}\n`,
);

NodeFs.cpSync(webSource, webTarget, { recursive: true });
console.log(
  `Built ${NodePath.relative(process.cwd(), appDir)} and ${NodePath.relative(process.cwd(), webTarget)}, ${google.builtIn ? "with" : "without"} a built-in Google client`,
);

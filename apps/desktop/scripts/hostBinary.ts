import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const nodeVersion = "26.8.1";
const hashes = {
  arm64: "6e577fd0d9db776db82306629e441a9dace416702622aebdd171c9dfaa41f4d2",
  x64: "fe9c6dbf9c8e1b4443803d75e2a20366e420dae650c747dbb116b22975751baf",
};
const root = resolve(import.meta.dirname, "..");
const cache = join(root, "release", "node-cache");
const dist = join(root, "dist");

export const prepareNode = () => {
  mkdirSync(cache, { recursive: true });
  for (const [arch, hash] of Object.entries(hashes)) {
    const name = "node-v" + nodeVersion + "-darwin-" + arch;
    const archive = join(cache, name + ".tar.gz");
    if (!existsSync(archive))
      execFileSync("curl", [
        "-fsSL",
        "--retry",
        "3",
        "-o",
        archive,
        "https://nodejs.org/dist/v" + nodeVersion + "/" + name + ".tar.gz",
      ]);
    if (createHash("sha256").update(readFileSync(archive)).digest("hex") !== hash)
      throw new Error("Checksum mismatch for " + archive);
    execFileSync("tar", ["-xzf", archive, "-C", cache, name + "/bin/node", name + "/LICENSE"]);
  }
};
const binary = (arch: string) =>
  join(cache, "node-v" + nodeVersion + "-darwin-" + arch, "bin", "node");

export const buildHost = () => {
  prepareNode();
  const slices = Object.keys(hashes).map((arch) => {
    const output = join(dist, "host-" + arch);
    const config = join(dist, "sea-" + arch + ".json");
    writeFileSync(
      config,
      JSON.stringify({
        main: join(dist, "managed.mjs"),
        mainFormat: "module",
        executable: binary(arch),
        output,
        execArgvExtension: "none",
        disableExperimentalSEAWarning: true,
        useSnapshot: false,
        useCodeCache: false,
      }),
    );
    execFileSync(binary(process.arch), ["--build-sea", config], { stdio: "inherit" });
    return output;
  });
  execFileSync("lipo", ["-create", ...slices, "-output", join(dist, "kinglet-host")]);
  copyFileSync(resolve(binary(process.arch), "../../LICENSE"), join(dist, "node-LICENSE"));
};

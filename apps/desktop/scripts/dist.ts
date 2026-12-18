import { copyFileSync, mkdirSync } from "node:fs";
import { buildHost } from "./hostBinary.ts";
import { Arch, build, Platform, type Configuration } from "electron-builder";
import * as NodePath from "node:path";
import electronPackage from "electron/package.json" with { type: "json" };
import { macSigning } from "./signing.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const publish = process.argv.includes("--publish") ? "always" : "never";
const signing = macSigning(process.env);

console.log(
  `Packaging Kinglet: ${signing.signed ? "signed" : "unsigned"}, ${signing.notarized ? "notarized" : "not notarized"}, publish ${publish}`,
);

buildHost();
const config: Configuration = {
  appId: "app.kinglet.desktop",
  productName: "Kinglet",
  copyright: "MIT License",
  electronVersion: electronPackage.version,
  npmRebuild: false,
  asar: true,
  directories: { app: "dist/app", output: "release", buildResources: "build" },
  files: ["**/*"],
  extraResources: [
    { from: "dist/web", to: "web" },
    { from: "dist/node-LICENSE", to: "node-LICENSE" },
  ],
  extraFiles: [
    {
      from: "build/app.kinglet.desktop.host.plist",
      to: "Library/LaunchAgents/app.kinglet.desktop.host.plist",
    },
  ],
  afterPack: async ({ arch, appOutDir }) => {
    if (arch !== Arch.universal) return;
    const helpers = NodePath.join(appOutDir, "Kinglet.app/Contents/Helpers");
    mkdirSync(helpers, { recursive: true });
    copyFileSync(NodePath.join(root, "dist/kinglet-host"), NodePath.join(helpers, "kinglet-host"));
  },
  artifactName: "Kinglet-${version}-${arch}.${ext}",
  electronFuses: {
    runAsNode: false,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    onlyLoadAppFromAsar: true,
  },
  mac: {
    category: "public.app-category.productivity",
    icon: "build/icon.icns",
    darkModeSupport: true,
    target: [
      { target: "dmg", arch: ["universal"] },
      { target: "zip", arch: ["universal"] },
    ],
    ...signing.options,
  },
  dmg: { title: "Kinglet ${version}" },
  publish: [{ provider: "github", owner: "fgaens", repo: "kinglet", releaseType: "draft" }],
};

await build({ projectDir: root, targets: Platform.MAC.createTarget(), config, publish });

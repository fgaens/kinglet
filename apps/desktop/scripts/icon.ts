import { execFileSync } from "node:child_process";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";

const root = NodePath.resolve(import.meta.dirname, "..");
const source = NodePath.resolve(root, "../../assets/icon.svg");
const output = NodePath.join(root, "build", "icon.icns");
const canvas = 1024;
const artwork = 824;
const inset = (canvas - artwork) / 2;

const svg = NodeFs.readFileSync(source, "utf8");
const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1];
const body = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(svg)?.[1];
if (viewBox === undefined || body === undefined) throw new Error(`Cannot parse ${source}`);

const padded = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}" viewBox="0 0 ${canvas} ${canvas}"><svg x="${inset}" y="${inset}" width="${artwork}" height="${artwork}" viewBox="${viewBox}">${body}</svg></svg>`;

const work = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-icon-"));
const paddedFile = NodePath.join(work, "icon.svg");
const iconset = NodePath.join(work, "icon.iconset");
NodeFs.writeFileSync(paddedFile, padded);
NodeFs.mkdirSync(iconset);

for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const pixels = size * scale;
    const name = scale === 1 ? `icon_${size}x${size}.png` : `icon_${size}x${size}@2x.png`;
    execFileSync("rsvg-convert", [
      "-w",
      String(pixels),
      "-h",
      String(pixels),
      "-o",
      NodePath.join(iconset, name),
      paddedFile,
    ]);
  }
}

NodeFs.mkdirSync(NodePath.dirname(output), { recursive: true });
execFileSync("iconutil", ["-c", "icns", "-o", output, iconset]);
NodeFs.rmSync(work, { recursive: true, force: true });
console.log(`Wrote ${NodePath.relative(process.cwd(), output)}`);

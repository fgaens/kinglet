import { execFileSync } from "node:child_process";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";

const root = NodePath.resolve(import.meta.dirname, "..");
const source = NodePath.resolve(root, "../../assets/icon.svg");
const output = NodePath.join(root, "public");

const svg = NodeFs.readFileSync(source, "utf8");
const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1];
const body = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(svg)?.[1];
const fill = /<rect[^>]*fill="([^"]+)"/.exec(svg)?.[1];
if (viewBox === undefined || body === undefined || fill === undefined)
  throw new Error(`Cannot parse ${source}`);

const icons = [
  { file: "icons/icon-192.png", size: 192, artwork: 1, opaque: false },
  { file: "icons/icon-512.png", size: 512, artwork: 1, opaque: false },
  { file: "icons/icon-maskable-512.png", size: 512, artwork: 0.8, opaque: true },
  { file: "apple-touch-icon.png", size: 180, artwork: 1, opaque: true },
];

const work = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-icons-"));
for (const icon of icons) {
  const artwork = Math.round(icon.size * icon.artwork);
  const inset = (icon.size - artwork) / 2;
  const background = icon.opaque
    ? `<rect width="${icon.size}" height="${icon.size}" fill="${fill}"/>`
    : "";
  const file = NodePath.join(work, `${NodePath.basename(icon.file)}.svg`);
  NodeFs.writeFileSync(
    file,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${icon.size}" height="${icon.size}" viewBox="0 0 ${icon.size} ${icon.size}">${background}<svg x="${inset}" y="${inset}" width="${artwork}" height="${artwork}" viewBox="${viewBox}">${body}</svg></svg>`,
  );
  const target = NodePath.join(output, icon.file);
  NodeFs.mkdirSync(NodePath.dirname(target), { recursive: true });
  execFileSync("rsvg-convert", [
    "-w",
    String(icon.size),
    "-h",
    String(icon.size),
    "-o",
    target,
    file,
  ]);
  console.log(`Wrote ${NodePath.relative(process.cwd(), target)}`);
}
NodeFs.rmSync(work, { recursive: true, force: true });

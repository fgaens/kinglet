import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { build, createLogger } from "vite";
import { describe, expect, it } from "vitest";
import {
  BUILD_FILE,
  type BuildDescription,
  staticDelivery,
  WORKER_FILE,
} from "../vite/staticDelivery.ts";

const settingsText = "Settings for Jane Doe's accounts. ".repeat(200);

const makeFixture = (
  greeting: string,
  root = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-delivery-")),
) => {
  const write = (file: string, content: string) => {
    NodeFs.mkdirSync(NodePath.dirname(NodePath.join(root, file)), { recursive: true });
    NodeFs.writeFileSync(NodePath.join(root, file), content);
  };
  write(
    "index.html",
    `<!doctype html><html><head><title>Kinglet</title><script src="/appearance.js"></script></head><body><div id="root"></div><script type="module" src="/src/main.js"></script></body></html>`,
  );
  write(
    "src/main.js",
    `import "./main.css";
const inbox = ${JSON.stringify(`${greeting} `.repeat(300))};
document.getElementById("root").textContent = inbox;
document.addEventListener("click", () => import("./settings.js").then((module) => module.open()));`,
  );
  write(
    "src/main.css",
    Array.from({ length: 60 }, (_, row) => `.row-${row} { padding-top: ${row}px; }`).join("\n"),
  );
  write("src/settings.js", `export const open = () => ${JSON.stringify(settingsText)};`);
  write("public/appearance.js", "document.documentElement.dataset.theme = 'light';\n");
  write("public/icons/icon-192.png", "not really a png");
  return root;
};

const buildFixture = async (root: string, options: Parameters<typeof staticDelivery>[0] = {}) => {
  const lines: Array<string> = [];
  const logger = createLogger("warn");
  logger.info = (message) => {
    lines.push(message);
  };
  await build({
    root,
    configFile: false,
    logLevel: "warn",
    customLogger: logger,
    plugins: [staticDelivery(options)],
    build: { outDir: "dist", emptyOutDir: true, reportCompressedSize: false },
  });
  const dist = NodePath.join(root, "dist");
  const description = JSON.parse(
    NodeFs.readFileSync(NodePath.join(dist, BUILD_FILE), "utf8"),
  ) as BuildDescription;
  return { dist, description, output: lines.join("\n") };
};

const assetNamed = (dist: string, prefix: string, extension: string) => {
  const name = NodeFs.readdirSync(NodePath.join(dist, "assets")).find(
    (file) => file.startsWith(prefix) && file.endsWith(extension),
  );
  if (name === undefined) throw new Error(`No ${prefix}*${extension} in the build`);
  return `assets/${name}`;
};

describe("static delivery plugin", () => {
  it("writes Brotli and gzip files next to every text file over 1 KB", async () => {
    const { dist } = await buildFixture(makeFixture("Hello from Kinglet"));
    const main = assetNamed(dist, "index-", ".js");
    const styles = assetNamed(dist, "index-", ".css");
    const settings = assetNamed(dist, "settings-", ".js");
    for (const file of [main, styles, settings]) {
      const original = NodeFs.readFileSync(NodePath.join(dist, file));
      expect(original.length).toBeGreaterThan(1024);
      const br = NodeFs.readFileSync(NodePath.join(dist, `${file}.br`));
      const gz = NodeFs.readFileSync(NodePath.join(dist, `${file}.gz`));
      expect(NodeZlib.brotliDecompressSync(br).equals(original)).toBe(true);
      expect(NodeZlib.gunzipSync(gz).equals(original)).toBe(true);
      expect(br.length).toBeLessThan(original.length);
    }
    for (const small of ["index.html", "appearance.js", "icons/icon-192.png"]) {
      expect(NodeFs.existsSync(NodePath.join(dist, `${small}.br`))).toBe(false);
      expect(NodeFs.existsSync(NodePath.join(dist, `${small}.gz`))).toBe(false);
    }
  });

  it("describes the build with its id and the files to precache", async () => {
    const { dist, description } = await buildFixture(makeFixture("Hello from Kinglet"));
    expect(description.build).toMatch(/^[0-9a-f]{12}$/);
    expect(description.precache).toEqual(
      [
        "/appearance.js",
        `/${assetNamed(dist, "index-", ".css")}`,
        `/${assetNamed(dist, "index-", ".js")}`,
        `/${assetNamed(dist, "settings-", ".js")}`,
        "/icons/icon-192.png",
        "/index.html",
      ].toSorted(),
    );
    expect(description.precache.some((file) => /\.(br|gz)$/.test(file))).toBe(false);
    expect(description.precache).not.toContain(`/${BUILD_FILE}`);
  });

  it("keeps the build id for the same sources and changes it with them", async () => {
    const root = makeFixture("Hello from Kinglet");
    const first = await buildFixture(root);
    const same = await buildFixture(root);
    const changed = await buildFixture(makeFixture("Welcome back to Kinglet", root));
    expect(same.description.build).toBe(first.description.build);
    expect(changed.description.build).not.toBe(first.description.build);
  });

  it("prints the Brotli size of the first load and of each part loaded later", async () => {
    const { dist, output } = await buildFixture(makeFixture("Hello from Kinglet"));
    const size = (file: string) => NodeFs.statSync(NodePath.join(dist, `${file}.br`)).size;
    const main = assetNamed(dist, "index-", ".js");
    const styles = assetNamed(dist, "index-", ".css");
    const settings = assetNamed(dist, "settings-", ".js");
    const html = NodeZlib.brotliCompressSync(
      NodeFs.readFileSync(NodePath.join(dist, "index.html")),
      {
        params: { [NodeZlib.constants.BROTLI_PARAM_QUALITY]: 11 },
      },
    ).length;
    const kilobytes = (bytes: number) => `${(bytes / 1000).toFixed(1)} kB`;
    expect(output).toContain("Brotli sizes");
    const first = output.split("\n").find((line) => line.trim().startsWith("first load"));
    expect(first).toContain(kilobytes(html + size(main) + size(styles)));
    expect(first).toContain(main);
    expect(first).not.toContain(settings);
    const later = output.split("\n").find((line) => line.trim().startsWith("settings"));
    expect(later).toContain(kilobytes(size(settings)));
    expect(later).toContain(settings);
  });

  it("writes the worker with the build's id and precache list and marks the page", async () => {
    const { dist, description } = await buildFixture(makeFixture("Hello from Kinglet"));
    const worker = NodeFs.readFileSync(NodePath.join(dist, WORKER_FILE), "utf8");
    expect(WORKER_FILE).toBe("sw.js");
    expect(worker).toContain(JSON.stringify(description.build));
    expect(worker).toContain(JSON.stringify(description.precache));
    expect(worker).toContain("respondWith");
    expect(description.precache).not.toContain("/sw.js");
    expect(NodeFs.readFileSync(NodePath.join(dist, "index.html"), "utf8")).toContain(
      `<meta name="kinglet-build" content="${description.build}" />`,
    );
  });

  it("writes the kill switch instead when the build drops the worker", async () => {
    const { dist } = await buildFixture(makeFixture("Hello from Kinglet"), { worker: "remove" });
    const worker = NodeFs.readFileSync(NodePath.join(dist, WORKER_FILE), "utf8");
    expect(worker).toContain("unregister");
    expect(worker).not.toContain("respondWith");
  });
});

import * as NodeCrypto from "node:crypto";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import type { Plugin, Rolldown } from "vite";
import {
  BUILD_META,
  WORKER_PATH,
  workerScript,
  type WorkerKind,
} from "../src/worker/serviceWorker.ts";

export const BUILD_FILE = "build.json";
export const WORKER_FILE = WORKER_PATH.slice(1);
export const COMPRESS_MIN_BYTES = 1024;

const TEXT_EXTENSIONS = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".map",
  ".svg",
  ".txt",
  ".webmanifest",
]);
const OUTSIDE_PRECACHE = new Set([BUILD_FILE, WORKER_FILE]);

export interface BuildDescription {
  readonly build: string;
  readonly precache: ReadonlyArray<string>;
}

export interface SizeRow {
  readonly name: string;
  readonly files: ReadonlyArray<string>;
  readonly brotli: number;
}

const isCompressed = (file: string) => file.endsWith(".br") || file.endsWith(".gz");

const listFiles = (root: string) =>
  NodeFs.readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      NodePath.relative(root, NodePath.join(entry.parentPath, entry.name))
        .split(NodePath.sep)
        .join("/"),
    )
    .toSorted();

export const brotli = (data: Buffer) =>
  NodeZlib.brotliCompressSync(data, {
    params: {
      [NodeZlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [NodeZlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length,
    },
  });

export const gzip = (data: Buffer) => NodeZlib.gzipSync(data, { level: 9 });

export const precacheList = (files: ReadonlyArray<string>) =>
  files
    .filter((file) => !isCompressed(file) && !file.endsWith(".map") && !OUTSIDE_PRECACHE.has(file))
    .map((file) => `/${file}`);

const buildIdOf = (root: string, precache: ReadonlyArray<string>) => {
  const hash = NodeCrypto.createHash("sha256");
  for (const url of precache) {
    hash.update(`${url}\n`);
    hash.update(NodeFs.readFileSync(NodePath.join(root, url.slice(1))));
  }
  return hash.digest("hex").slice(0, 12);
};

const compressible = (root: string, file: string) =>
  !isCompressed(file) &&
  TEXT_EXTENSIONS.has(NodePath.extname(file).toLowerCase()) &&
  NodeFs.statSync(NodePath.join(root, file)).size >= COMPRESS_MIN_BYTES;

const markPages = (root: string, precache: ReadonlyArray<string>, build: string) => {
  for (const url of precache.filter((file) => file.endsWith(".html"))) {
    const path = NodePath.join(root, url.slice(1));
    const html = NodeFs.readFileSync(path, "utf8");
    NodeFs.writeFileSync(
      path,
      html.replace("</head>", `<meta name="${BUILD_META}" content="${build}" /></head>`),
    );
  }
};

export const describeBuild = (root: string, worker: WorkerKind = "precache"): BuildDescription => {
  const precache = precacheList(listFiles(root));
  const description = { build: buildIdOf(root, precache), precache };
  markPages(root, precache, description.build);
  NodeFs.writeFileSync(NodePath.join(root, BUILD_FILE), `${JSON.stringify(description)}\n`);
  NodeFs.writeFileSync(NodePath.join(root, WORKER_FILE), workerScript(worker, description));
  for (const file of listFiles(root).filter((candidate) => compressible(root, candidate))) {
    const path = NodePath.join(root, file);
    const data = NodeFs.readFileSync(path);
    NodeFs.writeFileSync(`${path}.br`, brotli(data));
    NodeFs.writeFileSync(`${path}.gz`, gzip(data));
  }
  return description;
};

const brotliSize = (root: string, file: string) => {
  const path = NodePath.join(root, file);
  return NodeFs.existsSync(`${path}.br`)
    ? NodeFs.statSync(`${path}.br`).size
    : brotli(NodeFs.readFileSync(path)).length;
};

const chunkFiles = (
  chunks: ReadonlyMap<string, Rolldown.OutputChunk>,
  start: Rolldown.OutputChunk,
  skip: ReadonlySet<string>,
) => {
  const files = new Set<string>();
  const visit = (chunk: Rolldown.OutputChunk) => {
    if (files.has(chunk.fileName) || skip.has(chunk.fileName)) return;
    files.add(chunk.fileName);
    for (const css of chunk.viteMetadata?.importedCss ?? []) if (!skip.has(css)) files.add(css);
    for (const imported of chunk.imports) {
      const next = chunks.get(imported);
      if (next !== undefined) visit(next);
    }
  };
  visit(start);
  return [...files];
};

export const sizeReport = (root: string, bundle: Rolldown.OutputBundle): ReadonlyArray<SizeRow> => {
  const chunks = new Map(
    Object.values(bundle)
      .filter((output): output is Rolldown.OutputChunk => output.type === "chunk")
      .map((chunk) => [chunk.fileName, chunk]),
  );
  const pages = Object.keys(bundle).filter((file) => file.endsWith(".html"));
  const first = [
    ...pages,
    ...[...chunks.values()]
      .filter((chunk) => chunk.isEntry)
      .flatMap((chunk) => chunkFiles(chunks, chunk, new Set())),
  ];
  const loaded = new Set(first);
  const row = (name: string, files: ReadonlyArray<string>): SizeRow => ({
    name,
    files,
    brotli: files.reduce((total, file) => total + brotliSize(root, file), 0),
  });
  return [
    row("first load", first),
    ...[...chunks.values()]
      .filter((chunk) => chunk.isDynamicEntry && !chunk.isEntry)
      .map((chunk) => row(chunk.name, chunkFiles(chunks, chunk, loaded)))
      .toSorted((a, b) => b.brotli - a.brotli),
  ];
};

const kilobytes = (bytes: number) => `${(bytes / 1000).toFixed(1)} kB`;

export const formatSizes = (rows: ReadonlyArray<SizeRow>) => {
  const width = Math.max(...rows.map((entry) => entry.name.length));
  return [
    "Brotli sizes",
    ...rows.map(
      (entry) =>
        `  ${entry.name.padEnd(width)}  ${kilobytes(entry.brotli).padStart(9)}  ${entry.files.join(", ")}`,
    ),
  ].join("\n");
};

export const staticDelivery = (options: { readonly worker?: WorkerKind } = {}): Plugin => {
  let root = "";
  let log: (message: string) => void = () => undefined;
  return {
    name: "kinglet-static-delivery",
    apply: "build",
    configResolved: (config) => {
      root = NodePath.resolve(config.root, config.build.outDir);
      log = (message) => config.logger.info(message);
    },
    writeBundle: {
      order: "post",
      sequential: true,
      handler: (_options, bundle) => {
        const description = describeBuild(root, options.worker);
        log(`Build ${description.build}, ${description.precache.length} files to precache`);
        log(formatSizes(sizeReport(root, bundle)));
      },
    },
  };
};

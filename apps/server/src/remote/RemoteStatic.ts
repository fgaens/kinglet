import { Effect, FileSystem, Layer, Option, Path, Schema } from "effect";
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
  HttpStaticServer,
} from "effect/http";
import { ServerConfig } from "../config/ServerConfig.ts";
import { StaticRoute } from "../http/HttpApp.ts";

export const BUILD_FILE = "build.json";

const IMMUTABLE = "public, max-age=31536000, immutable";
const REVALIDATE = "no-cache";
const ICON = "max-age=86400";

const ICON_PATHS = new Set(["/apple-touch-icon.png", "/icon.svg"]);

const TEXT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json",
  ".svg": "image/svg+xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

const ENCODINGS = [
  { name: "br", extension: ".br" },
  { name: "gzip", extension: ".gz" },
] as const;

const BuildFile = Schema.fromJsonString(Schema.Struct({ build: Schema.String }));
const decodeBuildFile = Schema.decodeUnknownOption(BuildFile);

export const readBuild = Effect.gen(function* () {
  const config = yield* ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (Option.isNone(config.webDistDir)) return null;
  const text = yield* Effect.option(
    fs.readFileString(path.join(config.webDistDir.value, BUILD_FILE)),
  );
  return Option.getOrNull(Option.map(Option.flatMap(text, decodeBuildFile), (file) => file.build));
});

export const cacheControlFor = (pathname: string) => {
  if (pathname.startsWith("/assets/")) return IMMUTABLE;
  if (pathname.startsWith("/icons/") || ICON_PATHS.has(pathname)) return ICON;
  return REVALIDATE;
};

const acceptedEncodings = (header: string | undefined) => {
  const accepted = new Set<string>();
  for (const part of (header ?? "").split(",")) {
    const [name = "", ...parameters] = part.split(";").map((value) => value.trim().toLowerCase());
    const quality = parameters.find((parameter) => parameter.startsWith("q="));
    if (name === "" || (quality !== undefined && !(Number(quality.slice(2)) > 0))) continue;
    accepted.add(name);
  }
  return accepted;
};

const decodedPathname = (url: string) => {
  const query = url.indexOf("?");
  try {
    return decodeURIComponent(query === -1 ? url : url.slice(0, query));
  } catch {
    return null;
  }
};

const served = (status: number) => status === 200 || status === 206 || status === 304;

export const RemoteStaticRoute = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    if (Option.isNone(config.webDistDir)) return StaticRoute;
    const root = config.webDistDir.value;
    return Layer.effectDiscard(
      Effect.gen(function* () {
        const router = yield* HttpRouter.HttpRouter;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const files = yield* HttpStaticServer.make({ root, spa: true });
        const resolvedRoot = path.resolve(root);

        const isFile = (url: string) =>
          Option.match(path.resolveWithin(resolvedRoot, url.replace(/^\/+/, "")), {
            onNone: () => Effect.succeed(false),
            onSome: (file) =>
              fs.stat(file).pipe(
                Effect.map((info) => info.type === "File"),
                Effect.orElseSucceed(() => false),
              ),
          });

        const targetOf = Effect.fnUntraced(function* (
          request: HttpServerRequest.HttpServerRequest,
        ) {
          const pathname = decodedPathname(request.url);
          if (pathname === null) return null;
          if (pathname.endsWith("/")) return `${pathname}index.html`;
          if (yield* isFile(pathname)) return pathname;
          const accept = request.headers["accept"]?.toLowerCase() ?? "";
          return path.extname(pathname) === "" && accept.includes("text/html")
            ? "/index.html"
            : null;
        });

        const encodingOf = Effect.fnUntraced(function* (
          request: HttpServerRequest.HttpServerRequest,
          target: string,
        ) {
          if (TEXT_TYPES[path.extname(target).toLowerCase()] === undefined) return null;
          const accepted = acceptedEncodings(request.headers["accept-encoding"]);
          for (const encoding of ENCODINGS) {
            if (!accepted.has(encoding.name) && !accepted.has("*")) continue;
            if (yield* isFile(`${target}${encoding.extension}`)) return encoding;
          }
          return null;
        });

        const handler = Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const target = yield* targetOf(request);
          if (target === null) return yield* files;
          const encoding = yield* encodingOf(request, target);
          const response = yield* files.pipe(
            Effect.provideService(
              HttpServerRequest.HttpServerRequest,
              request.modify({ url: `${target}${encoding?.extension ?? ""}` }),
            ),
          );
          if (!served(response.status)) return response;
          const encoded =
            encoding === null
              ? {}
              : {
                  "content-encoding": encoding.name,
                  ...(response.headers["content-type"] === undefined
                    ? {}
                    : { "content-type": TEXT_TYPES[path.extname(target).toLowerCase()] }),
                };
          return HttpServerResponse.setHeaders(response, {
            "cache-control": cacheControlFor(target),
            vary: "accept-encoding",
            ...encoded,
          });
        }).pipe(Effect.catch(HttpServerRespondable.toResponse));

        yield* router.add("GET", "/*", handler);
      }),
    );
  }),
);

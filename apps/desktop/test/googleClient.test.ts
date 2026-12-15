import { build } from "esbuild";
import * as NodePath from "node:path";
import { describe, expect, it } from "vitest";
import { googleClient } from "../scripts/googleClient.ts";

const providers = NodePath.resolve(import.meta.dirname, "../../server/src/oauth/providers.ts");

const builtinClient = async (define: Record<string, string>) => {
  const result = await build({
    stdin: {
      contents: `import { GOOGLE_CLIENT } from ${JSON.stringify(providers)}; export default GOOGLE_CLIENT;`,
      resolveDir: import.meta.dirname,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    define,
    logLevel: "silent",
  });
  const source = result.outputFiles[0]?.text ?? "";
  const module: { readonly default: unknown } = await import(
    `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
  );
  return module.default;
};

describe("googleClient", () => {
  it("builds without a Google client when the variables are not set", async () => {
    const client = googleClient({});
    expect(client.builtIn).toBe(false);
    expect(await builtinClient(client.define)).toEqual({ clientId: "", clientSecret: "" });
  });

  it("builds the client id and secret into the server bundle", async () => {
    const client = googleClient({
      KINGLET_BUILTIN_GOOGLE_CLIENT_ID: " 1234567890-abc.apps.googleusercontent.com ",
      KINGLET_BUILTIN_GOOGLE_CLIENT_SECRET: "test-secret",
    });
    expect(client.builtIn).toBe(true);
    expect(await builtinClient(client.define)).toEqual({
      clientId: "1234567890-abc.apps.googleusercontent.com",
      clientSecret: "test-secret",
    });
  });

  it("refuses a client id without a secret", () => {
    expect(() =>
      googleClient({
        KINGLET_BUILTIN_GOOGLE_CLIENT_ID: "1234567890-abc.apps.googleusercontent.com",
      }),
    ).toThrow("Set both KINGLET_BUILTIN_GOOGLE_CLIENT_ID and KINGLET_BUILTIN_GOOGLE_CLIENT_SECRET");
  });
});

import { Effect, Layer, Option, Schema } from "effect";
import { McpProtocol, McpSchema, McpServer } from "effect/ai";
import { ServerConfig } from "../../config/ServerConfig.ts";
import { AgentMcp, MCP_PATH, MCP_SERVER_NAME } from "../AgentMcp.ts";
import { MailToolHandlers, MailToolkit, McpCaller } from "./MailTools.ts";

export class Unauthorized extends Schema.Error<Unauthorized>("Unauthorized")({
  ...McpSchema.McpErrorBase.fields,
  _tag: Schema.tag("Unauthorized"),
  code: Schema.tag(-32001),
}) {}

const bearer = (header: string | undefined) => {
  const match = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  return match?.[1];
};

export const McpAuth = McpServer.middleware<{ provides: McpCaller }>()(
  Effect.gen(function* () {
    const mcp = yield* AgentMcp;
    return (effect, { headers }) => {
      const token = bearer(headers["authorization"]);
      const threadId = token === undefined ? Option.none() : mcp.verify(token);
      return Option.match(threadId, {
        onNone: () => Effect.fail(new Unauthorized({ message: "Missing or expired agent token" })),
        onSome: (id) => Effect.provideService(effect, McpCaller, { threadId: id }),
      });
    };
  }),
);

const Registrations = McpServer.toolkit(MailToolkit).pipe(
  Layer.provide(McpAuth.layer),
  Layer.provide(MailToolHandlers),
);

export const McpRoute = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    return McpServer.layerHttp({
      name: MCP_SERVER_NAME,
      version: config.version,
      instructions:
        "Tools for the user's mailbox in Kinglet. Search before reading, and refer to messages by their id.",
      path: MCP_PATH,
      protocols: [
        McpProtocol.v2025_03_26,
        McpProtocol.v2025_06_18,
        McpProtocol.v2025_11_25,
        McpProtocol.v2026_07_28,
      ],
      allowSessionTermination: true,
      registrations: Registrations,
    });
  }),
);

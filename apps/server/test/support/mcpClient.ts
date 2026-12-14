import { Context, Effect, Layer } from "effect";
import { McpClient, McpProtocol } from "effect/ai";
import { FetchHttpClient } from "effect/http";
import type { McpEndpoint } from "../../src/agents/AgentProvider.ts";

export const connect = (endpoint: Pick<McpEndpoint, "url" | "headers">) =>
  Layer.build(
    McpClient.layerHttp({
      name: "kinglet-test",
      version: "1.0.0",
      url: endpoint.url,
      protocol: McpProtocol.v2025_06_18,
      headers: endpoint.headers,
    }).pipe(Layer.provide(FetchHttpClient.layer)),
  ).pipe(Effect.map(Context.get(McpClient.McpClient)));

export const call = (
  client: McpClient.McpClient,
  name: string,
  args: Record<string, unknown> = {},
) =>
  Effect.gen(function* () {
    const tools = yield* client.listTools();
    const tool = tools.find((candidate) => candidate.name === name);
    if (tool === undefined) return yield* Effect.die(`no tool ${name}`);
    const result = yield* client.callTool({ tool, arguments: args });
    const text = result.content.map((part) => ("text" in part ? part.text : "")).join("");
    return {
      isError: result.isError === true,
      text,
      data: (result.structuredContent ?? {}) as Record<string, unknown>,
    };
  });

export const messageIdOf = (client: McpClient.McpClient, subject: string) =>
  call(client, "search_messages", { query: subject }).pipe(
    Effect.map((result) => {
      const messages = result.data["messages"] as ReadonlyArray<{ id: string; subject: string }>;
      const found = messages.find((message) => message.subject === subject);
      if (found === undefined) throw new Error(`no message ${subject}`);
      return found.id;
    }),
  );

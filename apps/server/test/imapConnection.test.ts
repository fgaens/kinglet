import { Effect, Redacted } from "effect";
import * as NodeNet from "node:net";
import { describe, expect, it } from "vitest";
import { ImapAdapter } from "../src/mail/imap/ImapAdapter.ts";
import type { ConnectTarget } from "../src/mail/MailProvider.ts";

const unanswered = new Set(["SELECT", "EXAMINE", "LOGOUT"]);

const stallingServer = () =>
  new Promise<{
    readonly port: number;
    readonly commands: ReadonlyArray<string>;
    readonly close: () => void;
  }>((resolve) => {
    const commands: Array<string> = [];
    const sockets = new Set<NodeNet.Socket>();
    const server = NodeNet.createServer((socket) => {
      sockets.add(socket);
      socket.write("* OK [CAPABILITY IMAP4rev1] ready\r\n");
      let buffer = "";
      socket.on("data", (chunk) => {
        buffer += chunk.toString();
        let end = buffer.indexOf("\r\n");
        while (end >= 0) {
          const [tag, name = ""] = buffer.slice(0, end).split(" ");
          buffer = buffer.slice(end + 2);
          end = buffer.indexOf("\r\n");
          const command = name.toUpperCase();
          commands.push(command);
          if (unanswered.has(command)) continue;
          if (command === "CAPABILITY") socket.write("* CAPABILITY IMAP4rev1\r\n");
          socket.write(`${tag} OK done\r\n`);
        }
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        port: typeof address === "object" && address !== null ? address.port : 0,
        commands,
        close: () => {
          for (const socket of sockets) socket.destroy();
          server.close();
        },
      });
    });
  });

describe("an IMAP connection", () => {
  it("closes at once when it is stopped, without waiting for the server", async () => {
    const server = await stallingServer();
    try {
      const target: ConnectTarget = {
        config: {
          imap: { host: "127.0.0.1", port: server.port, security: "none" },
          smtp: { host: "127.0.0.1", port: server.port, security: "none" },
          username: "jane",
        },
        credentials: { _tag: "password", password: Redacted.make("secret") },
      };
      const started = Date.now();
      const exit = await Effect.runPromiseExit(
        Effect.scoped(
          ImapAdapter.connect(target).pipe(
            Effect.flatMap((connection) => connection.folderState("INBOX")),
          ),
        ).pipe(Effect.timeout("300 millis")),
      );
      expect(exit._tag).toBe("Failure");
      expect(Date.now() - started).toBeLessThan(2000);
      expect(server.commands).toContain("SELECT");
      expect(server.commands).not.toContain("LOGOUT");
    } finally {
      server.close();
    }
  });
});

import { once } from "node:events";
import { lstatSync, unlinkSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { type Profile, protocol, socketPath } from "../../host/profile.ts";
import desktop from "../../desktop/package.json" with { type: "json" };

export async function publishHost(profile: Profile, stop: () => void) {
  const path = socketPath(profile);
  const old = lstatSync(path, { throwIfNoEntry: false });
  if (old) {
    if (!old.isSocket() || old.uid !== process.getuid?.()) throw new Error("Unsafe control socket");
    unlinkSync(path);
  }
  const clients = new Set<Socket>();
  let stage = "Starting";
  let link: string | null = null;
  const send = (socket: Socket) =>
    socket.write(
      JSON.stringify({ protocol, id: profile.id, version: desktop.version, stage }) + "\n",
    );
  const server = createServer((socket) => {
    clients.add(socket);
    socket.on("close", () => clients.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.setEncoding("utf8");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk;
      if (buffer.length > 128) {
        socket.destroy();
        return;
      }
      while (buffer.includes("\n")) {
        const index = buffer.indexOf("\n");
        const command = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (command === "stop") {
          stop();
          return;
        }
        if (command === "attach" && link) socket.write(JSON.stringify({ link }) + "\n");
        else {
          socket.destroy();
          return;
        }
      }
    });
    send(socket);
  });
  server.listen(path);
  await once(server, "listening");
  return {
    progress(next: string, signIn: string | null = null) {
      stage = next;
      link = signIn;
      for (const client of clients) send(client);
    },
    close() {
      for (const client of clients) client.destroy();
      server.close();
    },
  };
}

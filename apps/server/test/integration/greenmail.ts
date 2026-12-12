import { execFileSync } from "node:child_process";
import * as NodeNet from "node:net";
import { ImapFlow } from "imapflow";

export const integrationEnabled = process.env["KINGLET_IT"] === "1";

export interface GreenMail {
  readonly imapPort: number;
  readonly smtpPort: number;
  readonly stop: () => void;
}

const waitForPort = async (port: number, timeoutMs: number) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const greeted = await new Promise<boolean>((resolve) => {
      const socket = NodeNet.connect({ host: "127.0.0.1", port });
      socket.once("data", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
      setTimeout(() => {
        socket.destroy();
        resolve(false);
      }, 500);
    });
    if (greeted) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`GreenMail did not open port ${port}`);
};

const waitForLogin = async (port: number, credentials: string, timeoutMs: number) => {
  const [login = "", rest = ""] = credentials.split(":");
  const [pass = ""] = rest.split("@");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const client = new ImapFlow({
      host: "127.0.0.1",
      port,
      secure: false,
      doSTARTTLS: false,
      auth: { user: login, pass },
      logger: false,
    });
    const ready = await client.connect().then(
      () => client.logout().then(() => true),
      () => false,
    );
    if (ready) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`GreenMail did not accept ${login} on port ${port}`);
};

export const startGreenMail = async (users: ReadonlyArray<string>): Promise<GreenMail> => {
  const id = execFileSync("docker", [
    "run",
    "-d",
    "--rm",
    "-p",
    "127.0.0.1::3143",
    "-p",
    "127.0.0.1::3025",
    "-e",
    `GREENMAIL_OPTS=-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=${users.join(",")}`,
    "greenmail/standalone:2.1.4",
  ])
    .toString()
    .trim();
  const port = (inner: number) =>
    Number(
      execFileSync("docker", ["port", id, `${inner}/tcp`])
        .toString()
        .trim()
        .split(":")
        .pop(),
    );
  const imapPort = port(3143);
  const smtpPort = port(3025);
  await waitForPort(imapPort, 30_000);
  await waitForPort(smtpPort, 30_000);
  for (const user of users) await waitForLogin(imapPort, user, 30_000);
  return {
    imapPort,
    smtpPort,
    stop: () => {
      execFileSync("docker", ["rm", "-f", id], { stdio: "ignore" });
    },
  };
};

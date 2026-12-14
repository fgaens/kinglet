import { Effect, Redacted } from "effect";
import { createTransport } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import {
  MailProviderError,
  type ConnectTarget,
  type SendReceipt,
  type SmtpEnvelope,
} from "../MailProvider.ts";

const unreachableCodes = new Set([
  "ECONNECTION",
  "ETIMEDOUT",
  "ESOCKET",
  "EDNS",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EHOSTUNREACH",
]);

interface SmtpErrorShape {
  readonly code?: string;
  readonly message?: string;
  readonly response?: string;
  readonly rejected?: ReadonlyArray<string>;
}

export const classifySmtpError = (cause: unknown): MailProviderError => {
  const error = (typeof cause === "object" && cause !== null ? cause : {}) as SmtpErrorShape;
  if (error.code === "EAUTH") {
    return new MailProviderError({
      reason: "auth",
      message: "The outgoing mail server rejected the username or password",
      cause,
    });
  }
  if (error.code !== undefined && unreachableCodes.has(error.code)) {
    return new MailProviderError({
      reason: "unreachable",
      message: `Could not reach the outgoing mail server (${error.code})`,
      cause,
    });
  }
  if (error.code === "EENVELOPE" && error.rejected !== undefined && error.rejected.length > 0) {
    return new MailProviderError({
      reason: "protocol",
      message: `The server refused these recipients: ${error.rejected.join(", ")}`,
      cause,
    });
  }
  return new MailProviderError({
    reason: "protocol",
    message: error.response ?? error.message ?? "The outgoing mail server returned an error",
    cause,
  });
};

export const transportOptions = (target: ConnectTarget): SMTPTransport.Options => {
  const { smtp, username } = target.config;
  return {
    host: smtp.host,
    port: smtp.port,
    secure: smtp.security === "tls",
    requireTLS: smtp.security === "starttls",
    ignoreTLS: smtp.security === "none",
    auth:
      target.credentials._tag === "oauth"
        ? {
            type: "OAuth2",
            user: username,
            accessToken: Redacted.value(target.credentials.accessToken),
          }
        : { user: username, pass: Redacted.value(target.credentials.password) },
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
    name: "kinglet.local",
  };
};

export const sendSmtp = (target: ConnectTarget, envelope: SmtpEnvelope, raw: Uint8Array) =>
  Effect.acquireUseRelease(
    Effect.sync(() => createTransport(transportOptions(target))),
    (transport) =>
      Effect.tryPromise({
        try: () =>
          transport.sendMail({
            envelope: { from: envelope.from, to: [...envelope.to] },
            raw: Buffer.from(raw),
          }),
        catch: classifySmtpError,
      }),
    (transport) => Effect.sync(() => transport.close()),
  ).pipe(
    Effect.map((info): SendReceipt => ({
      rejected: (info.rejected ?? []).map(String),
    })),
  );

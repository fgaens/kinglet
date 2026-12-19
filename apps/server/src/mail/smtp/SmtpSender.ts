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

const describeSmtpError = (cause: unknown) => {
  const error = (typeof cause === "object" && cause !== null ? cause : {}) as SmtpErrorShape;
  if (error.code === "EAUTH") {
    return {
      reason: "auth",
      message: "The outgoing mail server rejected the username or password",
    } as const;
  }
  if (error.code !== undefined && unreachableCodes.has(error.code)) {
    return {
      reason: "unreachable",
      message: `Could not reach the outgoing mail server (${error.code})`,
    } as const;
  }
  if (error.code === "EENVELOPE" && error.rejected !== undefined && error.rejected.length > 0) {
    return {
      reason: "protocol",
      message: `The server refused these recipients: ${error.rejected.join(", ")}`,
    } as const;
  }
  return {
    reason: "protocol",
    message: error.response ?? error.message ?? "The outgoing mail server returned an error",
  } as const;
};

const envelopeRefused = (cause: unknown) => {
  const code = typeof cause === "object" && cause !== null ? (cause as SmtpErrorShape).code : null;
  return code === "EAUTH" || code === "EENVELOPE";
};

export const classifySmtpError = (cause: unknown, dataSent = false): MailProviderError =>
  new MailProviderError({
    ...describeSmtpError(cause),
    cause,
    ...(dataSent && !envelopeRefused(cause) ? { afterData: true } : {}),
  });

const watchData = () => {
  const watch = { sent: false };
  const logger = {
    debug: (entry: { readonly tnx?: unknown } | undefined, message: unknown) => {
      if (
        entry?.tnx === "client" &&
        typeof message === "string" &&
        /^DATA$/i.test(message.trim())
      ) {
        watch.sent = true;
      }
    },
  };
  return { watch, logger };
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
    Effect.sync(() => {
      const { watch, logger } = watchData();
      const transport = createTransport({
        ...transportOptions(target),
        logger,
        transactionLog: true,
      });
      return { transport, watch };
    }),
    ({ transport, watch }) =>
      Effect.tryPromise({
        try: () =>
          transport.sendMail({
            envelope: { from: envelope.from, to: [...envelope.to] },
            raw: Buffer.from(raw),
          }),
        catch: (cause) => classifySmtpError(cause, watch.sent),
      }),
    ({ transport }) => Effect.sync(() => transport.close()),
  ).pipe(
    Effect.map((info): SendReceipt => ({
      rejected: (info.rejected ?? []).map(String),
    })),
  );

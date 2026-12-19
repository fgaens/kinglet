import { Cause, Effect, Exit, Queue, Redacted, Stream } from "effect";
import { ImapFlow, type FetchMessageObject, type ImapFlowOptions } from "imapflow";
import {
  MailProviderError,
  folderChangedError,
  type ConnectTarget,
  type ExpectedUidValidity,
  type MailConnection,
  type MailProviderAdapter,
  type RemoteFlags,
  type RemoteHeader,
} from "../MailProvider.ts";
import {
  addresses,
  flagsFromSet,
  hasAttachments,
  imapFlag,
  normalizeMessageId,
  roleFor,
} from "./mapping.ts";
import { sendSmtp } from "../smtp/SmtpSender.ts";

const unreachableCodes = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "ETIMEDOUT",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EAI_AGAIN",
  "EPIPE",
  "NoConnection",
  "ConnectionClosed",
  "ConnectionTimeout",
  "GreetingTimeout",
  "SocketTimeout",
]);

interface ImapErrorShape {
  readonly message?: string;
  readonly code?: string;
  readonly authenticationFailed?: boolean;
  readonly responseText?: string;
}

class FolderChanged extends Error {}

export const classifyImapError = (cause: unknown): MailProviderError => {
  if (cause instanceof FolderChanged) return folderChangedError();
  const error = (typeof cause === "object" && cause !== null ? cause : {}) as ImapErrorShape;
  if (error.authenticationFailed === true) {
    return new MailProviderError({
      reason: "auth",
      message: "The server rejected the username or password",
      cause,
    });
  }
  if (error.code !== undefined && unreachableCodes.has(error.code)) {
    return new MailProviderError({
      reason: "unreachable",
      message: `Could not reach the mail server (${error.code})`,
      cause,
    });
  }
  return new MailProviderError({
    reason: "protocol",
    message: error.responseText ?? error.message ?? "The mail server returned an error",
    cause,
  });
};

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: classifyImapError });

export const clientOptions = (target: ConnectTarget): ImapFlowOptions => {
  const { imap, username } = target.config;
  return {
    host: imap.host,
    port: imap.port,
    secure: imap.security === "tls",
    doSTARTTLS: imap.security === "starttls" ? true : imap.security === "none" ? false : undefined,
    auth:
      target.credentials._tag === "oauth"
        ? { user: username, accessToken: Redacted.value(target.credentials.accessToken) }
        : { user: username, pass: Redacted.value(target.credentials.password) },
    logger: false,
    clientInfo: { name: "kinglet" },
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 5 * 60_000,
  };
};

const validDate = (value: Date | string | undefined): Date | null => {
  if (value === undefined) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const toHeader = (message: FetchMessageObject): RemoteHeader => {
  const envelope = message.envelope;
  return {
    uid: message.uid,
    messageId: normalizeMessageId(envelope?.messageId),
    inReplyTo: normalizeMessageId(envelope?.inReplyTo),
    subject: envelope?.subject ?? "",
    from: addresses(envelope?.from),
    to: addresses(envelope?.to),
    cc: addresses(envelope?.cc),
    replyTo: addresses(envelope?.replyTo),
    date: validDate(envelope?.date) ?? validDate(message.internalDate) ?? new Date(0),
    flags: flagsFromSet(message.flags),
    size: message.size ?? 0,
    hasAttachments: hasAttachments(message.bodyStructure),
  };
};

const headerQuery = {
  uid: true,
  envelope: true,
  flags: true,
  size: true,
  internalDate: true,
  bodyStructure: true,
} as const;

const openClient = (target: ConnectTarget) =>
  Effect.acquireRelease(
    attempt(async () => {
      const client = new ImapFlow(clientOptions(target));
      client.on("error", () => undefined);
      await client.connect();
      return client;
    }),
    (client, exit) =>
      Exit.hasInterrupts(exit)
        ? Effect.sync(() => client.close())
        : Effect.promise(async () => {
            try {
              await client.logout();
            } catch {
              client.close();
            }
          }),
  );

const withLock = <A>(
  client: ImapFlow,
  path: string,
  run: () => Promise<A>,
  uidValidity?: ExpectedUidValidity,
) =>
  attempt(async () => {
    const lock = await client.getMailboxLock(path);
    try {
      if (uidValidity !== undefined && uidValidity !== null) {
        const mailbox = client.mailbox;
        if (mailbox === false || mailbox.uidValidity.toString() !== uidValidity) {
          throw new FolderChanged(path);
        }
      }
      return await run();
    } finally {
      lock.release();
    }
  });

const UID_BATCH = 500;

const DAY = 24 * 60 * 60 * 1000;

export const uidRanges = (uids: ReadonlyArray<number>): ReadonlyArray<string> => {
  const ranges: Array<string> = [];
  for (let index = 0; index < uids.length; index += UID_BATCH) {
    ranges.push(uids.slice(index, index + UID_BATCH).join(","));
  }
  return ranges;
};

const collect = async (iterator: AsyncGenerator<FetchMessageObject, unknown>) => {
  const result: Array<FetchMessageObject> = [];
  for await (const message of iterator) result.push(message);
  return result;
};

const makeConnection = (client: ImapFlow): MailConnection => ({
  listFolders: attempt(() => client.list()).pipe(
    Effect.map((folders) =>
      folders
        .filter((folder) => !folder.flags.has("\\Noselect") && !folder.flags.has("\\NonExistent"))
        .map((folder) => ({
          path: folder.path,
          name: folder.name,
          delimiter: folder.delimiter,
          role: roleFor(folder.path, folder.specialUse),
        })),
    ),
  ),

  folderState: (path) =>
    withLock(client, path, async () => {
      const mailbox = client.mailbox;
      if (mailbox === false) throw new Error(`Mailbox ${path} is not open`);
      const status = await client.status(path, { unseen: true });
      return {
        uidValidity: mailbox.uidValidity.toString(),
        uidNext: mailbox.uidNext,
        exists: mailbox.exists,
        unseen: status === false ? 0 : (status.unseen ?? 0),
      };
    }),

  fetchNewest: (path, count) =>
    withLock(client, path, async () => {
      const mailbox = client.mailbox;
      if (mailbox === false || mailbox.exists === 0) return [];
      const from = Math.max(1, mailbox.exists - count + 1);
      return (await collect(client.fetch(`${from}:*`, headerQuery))).map(toHeader);
    }),

  fetchUidRange: (path, fromUid) =>
    withLock(client, path, async () =>
      (await collect(client.fetch(`${fromUid}:*`, headerQuery, { uid: true })))
        .filter((message) => message.uid >= fromUid)
        .map(toHeader),
    ),

  fetchOlder: (path, beforeUid, count, uidValidity) =>
    withLock(
      client,
      path,
      async () => {
        if (beforeUid <= 1) return [];
        const uids = await client.search({ uid: `1:${beforeUid - 1}` }, { uid: true });
        if (!Array.isArray(uids) || uids.length === 0) return [];
        const selected = uids.slice(-count);
        return (await collect(client.fetch(selected.join(","), headerQuery, { uid: true }))).map(
          toHeader,
        );
      },
      uidValidity,
    ),

  searchSince: (path, since, uidValidity) =>
    withLock(
      client,
      path,
      async () => {
        const day = new Date(since.getTime() - DAY);
        const uids = await client.search(
          { or: [{ since: day }, { sentSince: day }] },
          { uid: true },
        );
        return Array.isArray(uids) ? uids : [];
      },
      uidValidity,
    ),

  fetchHeaders: (path, uids, uidValidity) =>
    withLock(
      client,
      path,
      async () => {
        const headers: Array<RemoteHeader> = [];
        for (const range of uidRanges(uids)) {
          for (const message of await collect(client.fetch(range, headerQuery, { uid: true }))) {
            headers.push(toHeader(message));
          }
        }
        return headers;
      },
      uidValidity,
    ),

  search: (path, words, unread) =>
    withLock(client, path, async () => {
      let found: ReadonlyArray<number> | undefined;
      for (const word of words) {
        const uids = await client.search(unread ? { text: word, seen: false } : { text: word }, {
          uid: true,
        });
        if (!Array.isArray(uids)) throw new Error(`The mail server refused to search ${path}`);
        const matched = new Set(uids);
        found = found === undefined ? uids : found.filter((uid) => matched.has(uid));
        if (found.length === 0) break;
      }
      return (found ?? []).toSorted((a, b) => a - b);
    }),

  fetchFlags: (path, fromUid) =>
    withLock(client, path, async () => {
      const messages = await collect(
        client.fetch(`${fromUid}:*`, { uid: true, flags: true }, { uid: true }),
      );
      return messages
        .filter((message) => message.uid >= fromUid)
        .map((message): RemoteFlags => ({ uid: message.uid, flags: flagsFromSet(message.flags) }));
    }),

  fetchSource: (path, uids, uidValidity) =>
    withLock(
      client,
      path,
      async () => {
        const result = new Map<number, Uint8Array>();
        if (uids.length === 0) return result;
        for await (const message of client.fetch(
          uids.join(","),
          { uid: true, source: true },
          { uid: true },
        )) {
          if (message.source !== undefined) result.set(message.uid, message.source);
        }
        return result;
      },
      uidValidity,
    ),

  setFlags: (path, uids, change, uidValidity) =>
    withLock(
      client,
      path,
      async () => {
        for (const range of uidRanges(uids)) {
          if (change.add !== undefined && change.add.length > 0) {
            await client.messageFlagsAdd(range, change.add.map(imapFlag), { uid: true });
          }
          if (change.remove !== undefined && change.remove.length > 0) {
            await client.messageFlagsRemove(range, change.remove.map(imapFlag), { uid: true });
          }
        }
      },
      uidValidity,
    ),

  move: (path, uids, destination, uidValidity) =>
    withLock(
      client,
      path,
      async () => {
        for (const range of uidRanges(uids)) {
          const result = await client.messageMove(range, destination, { uid: true });
          if (result === false) throw new Error(`Could not move messages to ${destination}`);
        }
      },
      uidValidity,
    ),

  expunge: (path, uids, uidValidity) =>
    withLock(
      client,
      path,
      async () => {
        for (const range of uidRanges(uids)) {
          const deleted = await client.messageDelete(range, { uid: true });
          if (!deleted) throw new Error("Could not delete messages");
        }
      },
      uidValidity,
    ),

  createFolder: (path) =>
    attempt(async () => {
      await client.mailboxCreate(path);
    }),

  append: (path, raw, flags) =>
    attempt(async () => {
      const result = await client.append(path, Buffer.from(raw), flags.map(imapFlag));
      if (result === false) throw new Error(`Could not save the message to ${path}`);
    }),

  hasMessageId: (path, messageIdHeader) =>
    withLock(client, path, async () => {
      const uids = await client.search(
        { header: { "message-id": messageIdHeader } },
        { uid: true },
      );
      if (!Array.isArray(uids)) throw new Error(`The mail server refused to search ${path}`);
      return uids.length > 0;
    }),
});

export const ImapAdapter: MailProviderAdapter = {
  kind: "imap",
  send: sendSmtp,
  connect: (target) => openClient(target).pipe(Effect.map(makeConnection)),
  watchInbox: (target) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const client = yield* openClient(target);
        yield* attempt(() => client.mailboxOpen("INBOX", { readOnly: true }));
        return Stream.callback<void, MailProviderError>((queue) =>
          Effect.sync(() => {
            const signal = () => {
              Queue.offerUnsafe(queue, undefined);
            };
            client.on("exists", signal);
            client.on("expunge", signal);
            client.on("flags", signal);
            client.on("close", () => {
              Queue.failCauseUnsafe(
                queue,
                Cause.fail(
                  new MailProviderError({
                    reason: "unreachable",
                    message: "IDLE connection closed",
                  }),
                ),
              );
            });
          }),
        );
      }),
    ),
};

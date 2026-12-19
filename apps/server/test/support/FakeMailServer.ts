import type { MailboxRole, MessageFlags } from "@kinglet/contracts";
import { Effect, PubSub, Redacted, Stream } from "effect";
import {
  MailProviderError,
  folderChangedError,
  type ConnectTarget,
  type ExpectedUidValidity,
  type MailConnection,
  type MailProviderAdapter,
  type RemoteHeader,
  type SmtpEnvelope,
} from "../../src/mail/MailProvider.ts";

export interface SentMessage {
  readonly envelope: SmtpEnvelope;
  readonly raw: string;
}

const headerValue = (raw: string, name: string) =>
  new RegExp(`^${name}:\\s*(.*)$`, "im").exec(raw)?.[1]?.trim() ?? null;

export interface FakeMessage {
  uid: number;
  header: RemoteHeader;
  source: string;
}

export interface FakeFolder {
  path: string;
  role: MailboxRole;
  uidValidity: string;
  nextUid: number;
  messages: Array<FakeMessage>;
}

const noFlags: MessageFlags = { seen: false, flagged: false, answered: false, draft: false };

export const rawMessage = (
  subject: string,
  body: string,
  from = "sender@example.com",
  references: ReadonlyArray<string> = [],
  headers: ReadonlyArray<string> = [],
) =>
  [
    `From: Sender <${from}>`,
    "To: jane@example.com",
    `Subject: ${subject}`,
    "Date: Tue, 01 Dec 2026 10:00:00 +0000",
    `Message-ID: <${subject.replace(/\W/g, "")}@example.com>`,
    ...(references.length === 0 ? [] : [`References: ${references.join(" ")}`]),
    ...headers,
    "Content-Type: text/plain; charset=utf-8",
    "",
    body,
    "",
  ].join("\r\n");

export class FakeMailServer {
  readonly folders = new Map<string, FakeFolder>();
  password = "secret";
  accessTokens = new Set<string>();
  readonly logins: Array<{ readonly user: string; readonly method: "password" | "oauth" }> = [];
  unreachable = false;
  failSource = false;
  connects = 0;
  openConnections = 0;
  readonly unreachableUsers = new Set<string>();
  readonly searches: Array<{
    readonly path: string;
    readonly words: ReadonlyArray<string>;
    readonly unread: boolean;
  }> = [];
  beforeSearch: (
    path: string,
    words: ReadonlyArray<string>,
  ) => Effect.Effect<void, MailProviderError> = () => Effect.void;
  beforeFolderState: (path: string) => Effect.Effect<void, MailProviderError> = () => Effect.void;
  readonly seenFlagsSet: Array<number> = [];
  readonly olderRequests: Array<string> = [];
  readonly sent: Array<SentMessage> = [];
  readonly createdFolders: Array<string> = [];
  smtpError: MailProviderError | null = null;
  beforeSend: Effect.Effect<void> = Effect.void;
  afterAccept: (raw: string) => Effect.Effect<void, MailProviderError> = () => Effect.void;
  readonly messageIdLookups: Array<{ readonly path: string; readonly messageIdHeader: string }> =
    [];
  readonly refusedRecipients = new Set<string>();
  beforeSourceReturned: Effect.Effect<void> = Effect.void;
  beforeSearchReturned: Effect.Effect<void> = Effect.void;
  private readonly signals = Effect.runSync(PubSub.unbounded<void>({ replay: 1 }));

  constructor() {
    this.addFolder("INBOX", "inbox");
    this.addFolder("Sent", "sent");
    this.addFolder("Archive", "archive");
  }

  addFolder(path: string, role: MailboxRole) {
    this.folders.set(path, { path, role, uidValidity: "1", nextUid: 1, messages: [] });
  }

  deliver(
    path: string,
    subject: string,
    options: {
      readonly flags?: Partial<MessageFlags>;
      readonly date?: Date;
      readonly inReplyTo?: string;
      readonly from?: { readonly name: string; readonly address: string };
      readonly to?: ReadonlyArray<{ readonly name: string; readonly address: string }>;
      readonly cc?: ReadonlyArray<{ readonly name: string; readonly address: string }>;
      readonly hasAttachments?: boolean;
      readonly messageId?: string | null;
      readonly references?: ReadonlyArray<string>;
      readonly body?: string;
      readonly headers?: ReadonlyArray<string>;
    } = {},
  ) {
    const folder = this.folders.get(path);
    if (folder === undefined) throw new Error(`no folder ${path}`);
    const uid = folder.nextUid++;
    const from = options.from ?? { name: "Sender", address: "sender@example.com" };
    folder.messages.push({
      uid,
      source: rawMessage(
        subject,
        options.body ?? `Body of ${subject}`,
        from.address,
        options.references,
        options.headers,
      ),
      header: {
        uid,
        messageId: options.messageId === undefined ? `<${uid}@example.com>` : options.messageId,
        inReplyTo: options.inReplyTo ?? null,
        subject,
        from: [from],
        to: options.to ?? [{ name: "", address: "jane@example.com" }],
        cc: options.cc ?? [],
        replyTo: [],
        date: options.date ?? new Date(Date.UTC(2026, 0, 1, 0, uid)),
        flags: { ...noFlags, ...options.flags },
        size: 100,
        hasAttachments: options.hasAttachments ?? false,
      },
    });
    return uid;
  }

  private place(folder: FakeFolder, message: Omit<FakeMessage, "uid">) {
    const uid = folder.nextUid++;
    folder.messages.push({ ...message, uid, header: { ...message.header, uid } });
    return uid;
  }

  fileCopy(path: string, raw: string) {
    const folder = this.folders.get(path);
    if (folder === undefined) throw new Error(`no folder ${path}`);
    this.place(folder, {
      source: raw,
      header: {
        uid: 0,
        messageId: headerValue(raw, "Message-ID"),
        inReplyTo: headerValue(raw, "In-Reply-To"),
        subject: headerValue(raw, "Subject") ?? "",
        from: [],
        to: [],
        cc: [],
        replyTo: [],
        date: new Date(),
        flags: { ...noFlags, seen: true },
        size: raw.length,
        hasAttachments: false,
      },
    });
  }

  signal() {
    Effect.runSync(PubSub.publish(this.signals, undefined));
  }

  private folder(
    path: string,
    uidValidity?: ExpectedUidValidity,
  ): Effect.Effect<FakeFolder, MailProviderError> {
    if (this.unreachable) {
      return Effect.fail(
        new MailProviderError({
          reason: "unreachable",
          message: "Could not reach the mail server",
        }),
      );
    }
    const folder = this.folders.get(path);
    if (folder === undefined) {
      return Effect.fail(
        new MailProviderError({ reason: "notFound", message: `No folder ${path}` }),
      );
    }
    if (uidValidity !== undefined && uidValidity !== null && uidValidity !== folder.uidValidity) {
      return Effect.fail(folderChangedError());
    }
    return Effect.succeed(folder);
  }

  private folderList() {
    return [...this.folders.values()].map((folder) => ({
      path: folder.path,
      name: folder.path,
      delimiter: "/",
      role: folder.role,
    }));
  }

  private matches(message: FakeMessage, word: string) {
    const { header } = message;
    const text = [
      header.subject,
      ...[...header.from, ...header.to, ...header.cc].flatMap((entry) => [
        entry.name,
        entry.address,
      ]),
      message.source,
    ]
      .join("\n")
      .toLowerCase();
    return text.includes(word.toLowerCase());
  }

  private connection(): MailConnection {
    const headers = (messages: ReadonlyArray<FakeMessage>) =>
      messages.map((message) => message.header);
    return {
      listFolders: Effect.suspend(() =>
        this.unreachable
          ? Effect.fail(
              new MailProviderError({
                reason: "unreachable",
                message: "Could not reach the mail server",
              }),
            )
          : Effect.succeed(this.folderList()),
      ),
      folderState: (path) =>
        this.beforeFolderState(path).pipe(
          Effect.andThen(this.folder(path)),
          Effect.map((folder) => ({
            uidValidity: folder.uidValidity,
            uidNext: folder.nextUid,
            exists: folder.messages.length,
            unseen: folder.messages.filter((message) => !message.header.flags.seen).length,
          })),
        ),
      fetchNewest: (path, count) =>
        this.folder(path).pipe(Effect.map((folder) => headers(folder.messages.slice(-count)))),
      fetchUidRange: (path, fromUid) =>
        this.folder(path).pipe(
          Effect.map((folder) => headers(folder.messages.filter((m) => m.uid >= fromUid))),
        ),
      fetchOlder: (path, beforeUid, count, uidValidity) =>
        this.folder(path, uidValidity).pipe(
          Effect.map((folder) => {
            this.olderRequests.push(`older ${count}`);
            return headers(folder.messages.filter((m) => m.uid < beforeUid).slice(-count));
          }),
        ),
      searchSince: (path, since, uidValidity) =>
        this.folder(path, uidValidity).pipe(
          Effect.map((folder) => {
            this.olderRequests.push("search since");
            return folder.messages.filter((m) => m.header.date >= since).map((m) => m.uid);
          }),
          Effect.tap(() => this.beforeSearchReturned),
        ),
      fetchHeaders: (path, uids, uidValidity) =>
        this.folder(path, uidValidity).pipe(
          Effect.map((folder) => {
            this.olderRequests.push(`headers ${uids.length}`);
            return headers(folder.messages.filter((m) => uids.includes(m.uid)));
          }),
        ),
      search: (path, words, unread) =>
        this.beforeSearch(path, words).pipe(
          Effect.andThen(this.folder(path)),
          Effect.map((folder) => {
            this.searches.push({ path, words, unread });
            return folder.messages
              .filter((m) => !unread || !m.header.flags.seen)
              .filter((m) => words.every((word) => this.matches(m, word)))
              .map((m) => m.uid);
          }),
        ),
      fetchFlags: (path, fromUid) =>
        this.folder(path).pipe(
          Effect.map((folder) =>
            folder.messages
              .filter((m) => m.uid >= fromUid)
              .map((m) => ({ uid: m.uid, flags: m.header.flags })),
          ),
        ),
      fetchSource: (path, uids, uidValidity) =>
        (this.failSource
          ? Effect.fail(new MailProviderError({ reason: "notFound", message: "Could not fetch" }))
          : this.folder(path, uidValidity)
        ).pipe(
          Effect.map(
            (folder) =>
              new Map(
                folder.messages
                  .filter((m) => uids.includes(m.uid))
                  .map((m) => [m.uid, new TextEncoder().encode(m.source)] as const),
              ),
          ),
          Effect.tap(() => this.beforeSourceReturned),
        ),
      setFlags: (path, uids, change, uidValidity) =>
        this.folder(path, uidValidity).pipe(
          Effect.map((folder) => {
            for (const message of folder.messages.filter((m) => uids.includes(m.uid))) {
              const flags = { ...message.header.flags };
              for (const flag of change.add ?? []) flags[flag] = true;
              for (const flag of change.remove ?? []) flags[flag] = false;
              message.header = { ...message.header, flags };
              if (change.add?.includes("seen")) this.seenFlagsSet.push(message.uid);
            }
          }),
        ),
      move: (path, uids, destination, uidValidity) =>
        Effect.all([this.folder(path, uidValidity), this.folder(destination)]).pipe(
          Effect.map(([source, target]) => {
            const moving = source.messages.filter((m) => uids.includes(m.uid));
            source.messages = source.messages.filter((m) => !uids.includes(m.uid));
            for (const message of moving) this.place(target, message);
          }),
        ),
      expunge: (path, uids, uidValidity) =>
        this.folder(path, uidValidity).pipe(
          Effect.map((folder) => {
            folder.messages = folder.messages.filter((m) => !uids.includes(m.uid));
          }),
        ),
      createFolder: (path) =>
        Effect.suspend(() => {
          if (this.folders.has(path)) {
            return Effect.fail(
              new MailProviderError({ reason: "protocol", message: `Folder ${path} exists` }),
            );
          }
          this.addFolder(path, "other");
          this.createdFolders.push(path);
          return Effect.void;
        }),
      hasMessageId: (path, messageIdHeader) =>
        this.folder(path).pipe(
          Effect.map((folder) => {
            this.messageIdLookups.push({ path, messageIdHeader });
            return folder.messages.some((m) => m.header.messageId === messageIdHeader);
          }),
        ),
      append: (path, raw, flags) =>
        this.folder(path).pipe(
          Effect.map((folder) => {
            const source = new TextDecoder().decode(raw);
            const flagSet = { ...noFlags };
            for (const flag of flags) flagSet[flag] = true;
            this.place(folder, {
              source,
              header: {
                uid: 0,
                messageId: headerValue(source, "Message-ID"),
                inReplyTo: headerValue(source, "In-Reply-To"),
                subject: headerValue(source, "Subject") ?? "",
                from: [],
                to: [],
                cc: [],
                replyTo: [],
                date: new Date(),
                flags: flagSet,
                size: raw.length,
                hasAttachments: false,
              },
            });
          }),
        ),
    };
  }

  private rejectCredentials(target: ConnectTarget) {
    const credentials = target.credentials;
    const accepted =
      credentials._tag === "oauth"
        ? this.accessTokens.has(Redacted.value(credentials.accessToken))
        : Redacted.value(credentials.password) === this.password;
    this.logins.push({ user: target.config.username, method: credentials._tag });
    return accepted
      ? null
      : new MailProviderError({
          reason: "auth",
          message: "The server rejected the username or password",
        });
  }

  readonly adapter: MailProviderAdapter = {
    kind: "imap",
    connect: (target) =>
      Effect.suspend(() => {
        if (this.unreachable || this.unreachableUsers.has(target.config.username)) {
          return Effect.fail(
            new MailProviderError({
              reason: "unreachable",
              message: "Could not reach the mail server",
            }),
          );
        }
        const rejected = this.rejectCredentials(target);
        if (rejected !== null) return Effect.fail(rejected);
        return Effect.acquireRelease(
          Effect.sync(() => {
            this.connects++;
            this.openConnections++;
            return this.connection();
          }),
          () =>
            Effect.sync(() => {
              this.openConnections--;
            }),
        );
      }),
    watchInbox: () => Stream.fromPubSub(this.signals),
    send: (target, envelope, raw) =>
      this.beforeSend.pipe(
        Effect.andThen(
          Effect.suspend(() => {
            if (this.smtpError !== null) return Effect.fail(this.smtpError);
            const rejected = this.rejectCredentials(target);
            if (rejected !== null) return Effect.fail(rejected);
            const source = new TextDecoder().decode(raw);
            this.sent.push({ envelope, raw: source });
            return this.afterAccept(source);
          }),
        ),
        Effect.as({
          rejected: envelope.to.filter((address) => this.refusedRecipients.has(address)),
        }),
      ),
  };
}

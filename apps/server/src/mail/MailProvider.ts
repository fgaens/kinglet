import type {
  Account,
  Address,
  ImapAccountConfig,
  MailboxRole,
  MessageFlags,
} from "@kinglet/contracts";
import { Data, type Effect, type Redacted, type Scope, type Stream } from "effect";

export class MailProviderError extends Data.TaggedError("MailProviderError")<{
  readonly reason: "unreachable" | "auth" | "protocol" | "notFound";
  readonly message: string;
  readonly cause?: unknown;
  readonly signInRequired?: boolean;
  readonly folderChanged?: boolean;
  readonly afterData?: boolean;
}> {}

export const folderChangedError = () =>
  new MailProviderError({
    reason: "notFound",
    message:
      "This folder changed on the mail server. Kinglet is syncing it again; try once more in a moment.",
    folderChanged: true,
  });

export type ExpectedUidValidity = string | null | undefined;

export interface RemoteFolder {
  readonly path: string;
  readonly name: string;
  readonly delimiter: string;
  readonly role: MailboxRole;
}

export interface FolderState {
  readonly uidValidity: string;
  readonly uidNext: number;
  readonly exists: number;
  readonly unseen: number;
}

export interface RemoteHeader {
  readonly uid: number;
  readonly messageId: string | null;
  readonly inReplyTo: string | null;
  readonly subject: string;
  readonly from: ReadonlyArray<Address>;
  readonly to: ReadonlyArray<Address>;
  readonly cc: ReadonlyArray<Address>;
  readonly replyTo: ReadonlyArray<Address>;
  readonly date: Date;
  readonly flags: MessageFlags;
  readonly size: number;
  readonly hasAttachments: boolean;
}

export interface RemoteFlags {
  readonly uid: number;
  readonly flags: MessageFlags;
}

export interface FlagChange {
  readonly add?: ReadonlyArray<keyof MessageFlags>;
  readonly remove?: ReadonlyArray<keyof MessageFlags>;
}

export interface SmtpEnvelope {
  readonly from: string;
  readonly to: ReadonlyArray<string>;
}

export interface SendReceipt {
  readonly rejected: ReadonlyArray<string>;
}

export interface MailConnection {
  readonly listFolders: Effect.Effect<ReadonlyArray<RemoteFolder>, MailProviderError>;
  readonly folderState: (path: string) => Effect.Effect<FolderState, MailProviderError>;
  readonly fetchNewest: (
    path: string,
    count: number,
  ) => Effect.Effect<ReadonlyArray<RemoteHeader>, MailProviderError>;
  readonly fetchUidRange: (
    path: string,
    fromUid: number,
  ) => Effect.Effect<ReadonlyArray<RemoteHeader>, MailProviderError>;
  readonly fetchOlder: (
    path: string,
    beforeUid: number,
    count: number,
    uidValidity?: ExpectedUidValidity,
  ) => Effect.Effect<ReadonlyArray<RemoteHeader>, MailProviderError>;
  readonly searchSince: (
    path: string,
    since: Date,
    uidValidity?: ExpectedUidValidity,
  ) => Effect.Effect<ReadonlyArray<number>, MailProviderError>;
  readonly fetchHeaders: (
    path: string,
    uids: ReadonlyArray<number>,
    uidValidity?: ExpectedUidValidity,
  ) => Effect.Effect<ReadonlyArray<RemoteHeader>, MailProviderError>;
  readonly search: (
    path: string,
    words: ReadonlyArray<string>,
    unread: boolean,
  ) => Effect.Effect<ReadonlyArray<number>, MailProviderError>;
  readonly fetchFlags: (
    path: string,
    fromUid: number,
  ) => Effect.Effect<ReadonlyArray<RemoteFlags>, MailProviderError>;
  readonly fetchSource: (
    path: string,
    uids: ReadonlyArray<number>,
    uidValidity?: ExpectedUidValidity,
  ) => Effect.Effect<ReadonlyMap<number, Uint8Array>, MailProviderError>;
  readonly setFlags: (
    path: string,
    uids: ReadonlyArray<number>,
    change: FlagChange,
    uidValidity?: ExpectedUidValidity,
  ) => Effect.Effect<void, MailProviderError>;
  readonly move: (
    path: string,
    uids: ReadonlyArray<number>,
    destination: string,
    uidValidity?: ExpectedUidValidity,
  ) => Effect.Effect<void, MailProviderError>;
  readonly expunge: (
    path: string,
    uids: ReadonlyArray<number>,
    uidValidity?: ExpectedUidValidity,
  ) => Effect.Effect<void, MailProviderError>;
  readonly createFolder: (path: string) => Effect.Effect<void, MailProviderError>;
  readonly append: (
    path: string,
    raw: Uint8Array,
    flags: ReadonlyArray<keyof MessageFlags>,
  ) => Effect.Effect<void, MailProviderError>;
  readonly hasMessageId: (
    path: string,
    messageIdHeader: string,
  ) => Effect.Effect<boolean, MailProviderError>;
}

export type AccountCredentials =
  | {
      readonly _tag: "password";
      readonly password: Redacted.Redacted<string>;
    }
  | {
      readonly _tag: "oauth";
      readonly accessToken: Redacted.Redacted<string>;
    };

export interface ConnectTarget {
  readonly config: ImapAccountConfig;
  readonly credentials: AccountCredentials;
}

export interface MailProviderAdapter {
  readonly kind: Account["provider"];
  readonly connect: (
    target: ConnectTarget,
  ) => Effect.Effect<MailConnection, MailProviderError, Scope.Scope>;
  readonly watchInbox: (target: ConnectTarget) => Stream.Stream<void, MailProviderError>;
  readonly send: (
    target: ConnectTarget,
    envelope: SmtpEnvelope,
    raw: Uint8Array,
  ) => Effect.Effect<SendReceipt, MailProviderError>;
}

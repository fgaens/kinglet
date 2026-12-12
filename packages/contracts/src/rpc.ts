import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { ComposeError, Draft, FlagUpdate, MessageIds, MoveTarget, SendResult } from "./compose.ts";
import { AccountId, MailboxId, MessageId } from "./ids.ts";
import {
  Account,
  AccountError,
  AddImapAccountInput,
  MailError,
  MailEvent,
  Mailbox,
  MessageDetail,
  MessageListInput,
  MessageListResult,
  MessageListScope,
} from "./mail.ts";
import { ServerInfo } from "./server.ts";

export class NaiRpcs extends RpcGroup.make(
  Rpc.make("server.getInfo", { success: ServerInfo }),
  Rpc.make("accounts.list", { success: Schema.Array(Account) }),
  Rpc.make("accounts.addImap", {
    payload: AddImapAccountInput,
    success: Account,
    error: AccountError,
  }),
  Rpc.make("accounts.remove", { payload: { accountId: AccountId }, error: AccountError }),
  Rpc.make("accounts.syncNow", { payload: { accountId: AccountId }, error: AccountError }),
  Rpc.make("mailboxes.list", { success: Schema.Array(Mailbox) }),
  Rpc.make("mailboxes.open", { payload: { mailboxId: MailboxId }, error: MailError }),
  Rpc.make("messages.list", { payload: MessageListInput, success: MessageListResult }),
  Rpc.make("messages.loadOlder", { payload: { scope: MessageListScope }, error: MailError }),
  Rpc.make("messages.get", {
    payload: { messageId: MessageId },
    success: MessageDetail,
    error: MailError,
  }),
  Rpc.make("messages.setFlags", {
    payload: { messageIds: MessageIds, flags: FlagUpdate },
    error: MailError,
  }),
  Rpc.make("messages.move", {
    payload: { messageIds: MessageIds, target: MoveTarget },
    error: MailError,
  }),
  Rpc.make("messages.delete", { payload: { messageIds: MessageIds }, error: MailError }),
  Rpc.make("mail.send", { payload: { draft: Draft }, success: SendResult, error: ComposeError }),
  Rpc.make("mail.events", { success: MailEvent, stream: true }),
) {}

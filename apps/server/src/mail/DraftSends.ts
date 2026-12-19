import {
  ComposeError,
  DraftSendError,
  type AccountId,
  type DraftContent,
  type DraftId,
  type DraftSaved,
  type DraftSendResult,
} from "@kinglet/contracts";
import {
  Cause,
  Context,
  Duration,
  Effect,
  Fiber,
  FiberMap,
  Layer,
  Option,
  Semaphore,
} from "effect";
import { DraftStore, type DraftAuthor, type DraftClaim, type SendingDraft } from "./DraftStore.ts";
import { MailComposer } from "./MailComposer.ts";
import { MailStore } from "./MailStore.ts";
import { MailSync } from "./MailSync.ts";

export const SENT_LOOKUP_TIMEOUT: Duration.Input = "20 seconds";

const failed = (
  saved: DraftSaved,
  error: { readonly reason: DraftSendError["reason"]; readonly message: string },
  invalid: ReadonlyArray<string> = [],
) =>
  new DraftSendError({
    reason: error.reason,
    message: error.message,
    invalid: [...invalid],
    saved,
  });

const make = Effect.gen(function* () {
  const drafts = yield* DraftStore;
  const composer = yield* MailComposer;
  const store = yield* MailStore;
  const sync = yield* MailSync;
  const fibers = yield* FiberMap.make<DraftId, DraftSendResult, DraftSendError>();
  const lock = Semaphore.makeUnsafe(1);

  const inSent = (accountId: AccountId, messageIdHeader: string | null) =>
    Effect.gen(function* () {
      if (messageIdHeader === null) return false;
      const known = yield* store.findMailboxByRole(accountId, "sent");
      return yield* sync.withConnection(accountId, (connection) =>
        Effect.gen(function* () {
          const path = Option.isSome(known)
            ? known.value.path
            : (yield* connection.listFolders).find((folder) => folder.role === "sent")?.path;
          return path === undefined ? false : yield* connection.hasMessageId(path, messageIdHeader);
        }),
      );
    }).pipe(
      Effect.timeout(SENT_LOOKUP_TIMEOUT),
      Effect.catch((error) =>
        Effect.as(
          Effect.logWarning("Could not look for a sent draft in Sent", String(error)),
          false,
        ),
      ),
    );

  const settle = (id: DraftId, accountId: AccountId, messageIdHeader: string | null) =>
    Effect.gen(function* () {
      const found = yield* inSent(accountId, messageIdHeader);
      yield* lock.withPermits(1)(found ? drafts.markSent(id, []) : drafts.reopen(id, true));
      return found;
    });

  const run = (claimed: Extract<DraftClaim, { readonly _tag: "claimed" }>) => {
    const { saved } = claimed;
    const id = saved.id;
    return composer
      .sendDraft(claimed.draft, {
        messageIdHeader: claimed.messageIdHeader,
        beforeSubmit: drafts.markSubmitted(id),
        afterAccepted: (result) => lock.withPermits(1)(drafts.markSent(id, result.rejected)),
      })
      .pipe(
        Effect.map((result): DraftSendResult => ({ id, result })),
        Effect.catchTags({
          ComposeError: (error: ComposeError) =>
            lock
              .withPermits(1)(drafts.reopen(id, false))
              .pipe(Effect.andThen(Effect.fail(failed(saved, error, error.invalid)))),
          SubmitUncertain: (error) =>
            settle(id, claimed.draft.accountId, claimed.messageIdHeader).pipe(
              Effect.flatMap((found) =>
                found
                  ? Effect.succeed<DraftSendResult>({
                      id,
                      result: { messageIdHeader: claimed.messageIdHeader, rejected: [] },
                    })
                  : Effect.fail(
                      failed(saved, {
                        reason: "uncertain",
                        message: `${error.message}. Check Sent before sending it again.`,
                      }),
                    ),
              ),
            ),
        }),
        Effect.onError((cause) =>
          Cause.hasDies(cause) ? lock.withPermits(1)(drafts.reopen(id, true)) : Effect.void,
        ),
      );
  };

  const send = Effect.fn("DraftSends.send")(function* (
    id: DraftId,
    baseVersion: number,
    content: DraftContent,
    author: DraftAuthor,
  ) {
    const started = yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const claim = yield* drafts.claim(id, baseVersion, content, author);
        switch (claim._tag) {
          case "sent":
            return { _tag: "done", value: { id: claim.id, result: claim.result } } as const;
          case "invalid":
            return yield* failed(claim.saved, claim.problem, claim.problem.invalid);
          case "sending": {
            const fiber = yield* FiberMap.get(fibers, claim.id);
            if (Option.isNone(fiber))
              return yield* Effect.die("A sending draft has no send running");
            return { _tag: "join", fiber: fiber.value } as const;
          }
          case "claimed": {
            const fiber = yield* FiberMap.run(fibers, claim.saved.id, run(claim));
            return { _tag: "join", fiber } as const;
          }
        }
      }),
    );
    return started._tag === "done" ? started.value : yield* Fiber.join(started.fiber);
  });

  const resolve = (row: SendingDraft) =>
    row.stage === "prepared"
      ? drafts.reopen(row.id, false)
      : Effect.asVoid(settle(row.id, row.accountId, row.messageIdHeader));

  yield* Effect.forEach(yield* drafts.sending, resolve, {
    concurrency: "unbounded",
    discard: true,
  });

  return { send };
});

export class DraftSends extends Context.Service<DraftSends, Effect.Success<typeof make>>()(
  "kinglet/mail/DraftSends",
) {
  static readonly layer = Layer.effect(DraftSends, make);
}

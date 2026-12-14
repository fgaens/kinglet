import {
  normalizeSender,
  UnsubscribeError,
  type IsoDateTime,
  type MessageId,
  type UnsubscribeResult,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option } from "effect";
import { MailComposer } from "./MailComposer.ts";
import { MailStore } from "./MailStore.ts";
import { UnsubscribeTransport } from "./UnsubscribeTransport.ts";

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const composer = yield* MailComposer;
  const transport = yield* UnsubscribeTransport;

  const unsubscribe = Effect.fn("MailUnsubscribe.unsubscribe")(function* (messageId: MessageId) {
    const message = yield* store.getMessage(messageId);
    const body = yield* store.getBody(messageId);
    const target = Option.getOrNull(body)?.unsubscribe ?? null;
    if (Option.isNone(message) || target === null) {
      return yield* new UnsubscribeError({
        reason: "unavailable",
        message: "This message has no unsubscribe information",
      });
    }
    if (target.method === "link") {
      return yield* new UnsubscribeError({
        reason: "openPage",
        message: "Open the sender's unsubscribe page to finish",
      });
    }
    if (target.method === "oneClick") {
      yield* transport.post(target.url);
    } else {
      yield* composer
        .send(
          {
            accountId: message.value.summary.accountId,
            to: [{ name: "", address: target.address }],
            cc: [],
            bcc: [],
            subject: target.subject,
            text: target.body,
            replyToMessageId: null,
          },
          { recordContacts: false },
        )
        .pipe(
          Effect.mapError(
            (error) =>
              new UnsubscribeError({
                reason: "failed",
                message: `Could not send the unsubscribe email: ${error.message}`,
              }),
          ),
        );
    }
    const requestedAt = new Date().toISOString() as IsoDateTime;
    yield* store.recordUnsubscribe(
      normalizeSender(message.value.summary.from[0]?.address ?? ""),
      target.method,
      requestedAt,
    );
    return { method: target.method, requestedAt } satisfies UnsubscribeResult;
  });

  return { unsubscribe };
});

export class MailUnsubscribe extends Context.Service<
  MailUnsubscribe,
  Effect.Success<typeof make>
>()("kinglet/mail/MailUnsubscribe") {
  static readonly layer = Layer.effect(MailUnsubscribe, make);
}

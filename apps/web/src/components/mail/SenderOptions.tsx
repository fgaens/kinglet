import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  newMailVerdict,
  normalizeSender,
  type NewMailFacts,
  type NewMailPolicy,
  type ScreeningDecision,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import { useDeviceNotifications } from "../../hooks/useDeviceNotifications.ts";
import type { MessageActions } from "../../hooks/useMessageActions.ts";
import { decisionKeys } from "../../hooks/useScreenerActions.ts";
import { SettingsLink } from "../settings/SettingsLink.tsx";
import { moveSenderMenuOpenAtom } from "../../state/mail.ts";
import { decideSendersAtom } from "../../state/screener.ts";
import { senderListAtom, senderListKey } from "../../state/senders.ts";
import { settingsAtom } from "../../state/settings.ts";
import { SenderRow } from "../settings/DestinationsSection.tsx";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";

export function alertReason(policy: NewMailPolicy, facts: NewMailFacts) {
  const verdict = newMailVerdict(policy, facts);
  if (verdict === "triage") return "Smart notifications check whether replies need your attention.";
  if (verdict === "notify") {
    if (facts.watched) return "Watching replies overrides the sender’s alert setting.";
    return facts.preference === "always"
      ? "Always includes The Feed and Paper Trail."
      : "Inbox alerts are on by default.";
  }
  if (facts.muted) return "Muted replies are marked read and archived.";
  if (facts.screenedOut) return "Screening blocks alerts until you allow this sender.";
  if (facts.preference === "never") return "This sender is silent unless you watch replies.";
  return facts.destination !== "imbox"
    ? "The Feed and Paper Trail are quiet by default."
    : "Only selected senders and watched conversations notify you.";
}

function SenderDetails({
  actions,
  address,
  close,
}: {
  actions: MessageActions;
  address: string;
  close: () => void;
}) {
  const result = useAtomValue(senderListAtom(senderListKey({ query: address, limit: 100 })));
  const settings = AsyncResult.getOrElse(useAtomValue(settingsAtom), () => null);
  const device = useDeviceNotifications();
  const decide = useAtomSet(decideSendersAtom, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const screen = async (decision: ScreeningDecision) => {
    const exit = await decide({
      payload: { addresses: [address], decision },
      reactivityKeys: decisionKeys,
    });
    if (Exit.isSuccess(exit)) close();
    else {
      const failure = Cause.findErrorOption(exit.cause);
      setError(failure._tag === "Some" ? failure.value.message : "Could not change screening.");
    }
  };
  const sender = AsyncResult.getOrElse(result, () => null)?.senders.find(
    (entry) => entry.address === address,
  );
  const screening = settings?.screener.enabled === true;
  return (
    <div className="flex flex-col gap-3 text-sm">
      {sender ? (
        <>
          <p className="text-xs text-muted">
            Destinations apply to past and future mail across all accounts. Your server folders stay
            as they are.
          </p>
          <ul className="rounded-lg border border-border">
            <SenderRow
              sender={sender}
              screenerOn={screening}
              onSetDestination={(next) => {
                close();
                void actions.moveSender(next);
              }}
              onSetNotify={(next) => void actions.setSenderNotify(next)}
              onDecide={(decision) => void screen(decision)}
            />
          </ul>
          {screening && settings.screener.moveScreenedOut ? (
            <p className="text-xs text-muted">
              Screening out a sender also moves their mail to Screened Out on the server.
            </p>
          ) : null}
        </>
      ) : (
        <p>
          {AsyncResult.isInitial(result)
            ? "Loading sender…"
            : "Sender settings unavailable for " + address}
        </p>
      )}
      <h3 className="font-medium">This conversation</h3>
      <div className="flex flex-wrap gap-2">
        <Button aria-pressed={actions.watched} onClick={actions.toggleWatch}>
          {actions.watched ? "Stop watching replies" : "Watch replies"}
        </Button>
        <Button
          onClick={() => {
            close();
            void actions.toggleMute();
          }}
        >
          {actions.muted ? "Unmute conversation" : "Mute and archive replies"}
        </Button>
      </div>
      {sender && settings ? (
        <p role="status" className="text-sm text-muted">
          {alertReason(settings.notifications.newMail, {
            destination: sender.destination,
            preference: sender.notify,
            screenedOut:
              screening && (sender.decision === "pending" || sender.decision === "denied"),
            muted: actions.muted,
            watched: actions.watched,
          })}
        </p>
      ) : null}
      {device.supported && !device.enabled ? (
        <p className="text-xs text-muted">
          Desktop alerts are off on this device.{" "}
          <SettingsLink
            className="text-accent hover:underline"
            section="notifications"
            onNavigate={close}
          >
            Notifications
          </SettingsLink>
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function SenderOptions({ actions }: { actions: MessageActions }) {
  const [open, setOpen] = useAtom(moveSenderMenuOpenAtom);
  const blocked = useChangesBlocked();
  const address = normalizeSender(actions.current?.from[0]?.address ?? "");
  return (
    <Dialog open={open && actions.current !== null} onOpenChange={setOpen} title="Sender options">
      {blocked ? (
        <p>Reconnect to change sender options.</p>
      ) : open && address ? (
        <SenderDetails
          key={address}
          actions={actions}
          address={address}
          close={() => setOpen(false)}
        />
      ) : (
        <p>This message has no sender address.</p>
      )}
    </Dialog>
  );
}

import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  NEW_MAIL_POLICIES,
  SENDER_NOTIFY_LABELS,
  type Account,
  type AssistantNotificationSettings,
  type ConversationId,
  type NewMailPolicy,
  type NotificationSettings,
  type SenderInfo,
  type ServerSettingsPatch,
  type WatchedConversation,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { useManagedOn } from "../../hooks/useDevice.ts";
import { useDeviceNotifications } from "../../hooks/useDeviceNotifications.ts";
import { useDefaultProvider } from "../../hooks/useStartThread.ts";
import { SettingsLink } from "./SettingsLink.tsx";
import { accountsAtom, unwatchAtom, watchedAtom } from "../../state/mail.ts";
import { customNotifyAtom, senderKeys, setNotifyAtom } from "../../state/senders.ts";
import { settingsAtom, updateSettingsAtom } from "../../state/settings.ts";
import { Button } from "../ui/Button.tsx";
import { ManagedNote } from "./ManagedNote.tsx";
import { SettingRow } from "./ScreenerSection.tsx";

export const policyText: Record<NewMailPolicy, { readonly title: string; readonly body: string }> =
  {
    imbox: {
      title: "All Inbox mail",
      body: "Every new message from an Inbox sender. The Feed and Paper Trail are quiet by default.",
    },
    selected: {
      title: "Only senders and conversations I pick",
      body: "Senders set to Always and conversations where you turned on reply notifications.",
    },
    smart: {
      title: "Smart",
      body: "Inbox mail the assistant says needs a reply or an action, plus the senders and conversations you pick.",
    },
  };

export const assistantText: Record<keyof AssistantNotificationSettings, string> = {
  finished: "Assistant finished a reply",
  approval: "Assistant needs your approval",
  question: "Assistant has a question",
  failed: "Assistant failed",
};

const assistantKeys = Object.keys(assistantText) as ReadonlyArray<
  keyof AssistantNotificationSettings
>;

export interface DeviceState {
  readonly offered?: boolean;
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly blocked: boolean;
}

const deviceDescription = (device: DeviceState) => {
  if (!device.supported) return "This browser cannot show notifications.";
  if (device.blocked) return "Blocked for Kinglet. Allow notifications in your browser settings.";
  return "Show notifications on this device while Kinglet is in the background. Stored per device.";
};

export function NotificationsForm(props: {
  readonly device: DeviceState;
  readonly settings: NotificationSettings | null;
  readonly senders: ReadonlyArray<SenderInfo> | null;
  readonly conversations: ReadonlyArray<WatchedConversation> | null;
  readonly accounts: ReadonlyArray<Account>;
  readonly agentAvailable: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly managedOn?: string | null;
  readonly onDevice: (enabled: boolean) => void;
  readonly onChange: (patch: NonNullable<ServerSettingsPatch["notifications"]>) => void;
  readonly onResetSender: (address: string) => void;
  readonly onUnwatch: (id: ConversationId) => void;
}) {
  const { settings } = props;
  const accountEmail = (conversation: WatchedConversation) =>
    props.accounts.find((account) => account.id === conversation.accountId)?.email ?? "";
  return (
    <div className="flex flex-col gap-6">
      {props.device.offered === false ? null : (
        <section className="flex flex-col gap-2" aria-labelledby="notify-device">
          <h3 id="notify-device" className="text-sm font-semibold">
            This device
          </h3>
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
            <SettingRow
              id="notify-desktop"
              title="Desktop notifications"
              description={deviceDescription(props.device)}
              checked={props.device.enabled}
              disabled={!props.device.supported}
              onChange={props.onDevice}
            />
          </ul>
        </section>
      )}

      {props.managedOn !== undefined && props.managedOn !== null ? (
        <ManagedNote text={props.managedOn} />
      ) : settings === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : (
        <>
          <section className="flex flex-col gap-2" aria-labelledby="notify-new-mail">
            <h3 id="notify-new-mail" className="text-sm font-semibold">
              New mail
            </h3>
            <div
              role="radiogroup"
              aria-labelledby="notify-new-mail"
              className="divide-y divide-border rounded-lg border border-border bg-surface-raised"
            >
              {NEW_MAIL_POLICIES.map((policy) => (
                <label key={policy} className="flex cursor-pointer items-start gap-3 px-4 py-3">
                  <input
                    type="radio"
                    name="new-mail-policy"
                    value={policy}
                    className="mt-1 accent-[var(--color-accent)]"
                    checked={settings.newMail === policy}
                    disabled={props.saving}
                    onChange={() => props.onChange({ newMail: policy })}
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex items-center gap-1.5 text-sm font-medium">
                      {policy === "smart" ? <Sparkles className="size-3.5 text-accent" /> : null}
                      {policyText[policy].title}
                    </span>
                    <span className="text-sm text-muted">{policyText[policy].body}</span>
                    {policy === "smart" ? (
                      <span className="mt-1 text-xs text-muted" id="notify-smart-cost">
                        Uses your agent's tokens: when new Inbox mail arrives, the assistant triages
                        it in one short turn. If it has not answered within a minute, Kinglet
                        notifies anyway.
                      </span>
                    ) : null}
                  </span>
                </label>
              ))}
            </div>
            {settings.newMail === "smart" && !props.agentAvailable ? (
              <p className="text-sm text-warning" role="status">
                No agent is signed in, so all Inbox mail notifies for now.
              </p>
            ) : null}
            <p className="text-xs text-muted">
              Muted conversations and screened mail stay quiet. Watching replies overrides Never.
              Always includes The Feed and Paper Trail.
            </p>
          </section>

          <section className="flex flex-col gap-2" aria-labelledby="notify-assistant">
            <h3 id="notify-assistant" className="text-sm font-semibold">
              Assistant
            </h3>
            <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
              {assistantKeys.map((key) => (
                <SettingRow
                  key={key}
                  id={`notify-assistant-${key}`}
                  title={assistantText[key]}
                  description={
                    key === "finished"
                      ? "When a conversation with the assistant has a new reply."
                      : key === "approval"
                        ? "When the assistant waits for you to allow an action."
                        : key === "question"
                          ? "When the assistant asks you to choose."
                          : "When an assistant turn stops with an error."
                  }
                  checked={settings.assistant[key]}
                  disabled={props.saving}
                  onChange={(checked) => props.onChange({ assistant: { [key]: checked } })}
                />
              ))}
            </ul>
          </section>
        </>
      )}

      {props.error === null ? null : (
        <p className="text-sm text-danger" role="alert">
          {props.error}
        </p>
      )}

      <section className="flex flex-col gap-2" aria-labelledby="notify-senders">
        <div className="flex justify-between gap-2">
          <h3 id="notify-senders" className="text-sm font-semibold">
            Sender exceptions
          </h3>
          <SettingsLink section="senders" className="text-xs text-accent hover:underline">
            Manage senders
          </SettingsLink>
        </div>
        {props.senders === null ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : props.senders.length === 0 ? (
          <p className="text-sm text-muted">
            No sender has its own setting. Use Sender options in a message or visit Settings →
            Senders.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
            {props.senders.map((sender) => (
              <li
                key={sender.address}
                aria-label={sender.address}
                className="flex items-center gap-3 px-4 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {sender.name === "" ? sender.address : sender.name}
                  </div>
                  {sender.name === "" ? null : (
                    <div className="truncate text-xs text-muted">{sender.address}</div>
                  )}
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${
                    sender.notify === "always"
                      ? "bg-accent-soft text-accent"
                      : "bg-surface text-muted"
                  }`}
                >
                  {SENDER_NOTIFY_LABELS[sender.notify]}
                </span>
                <Button
                  variant="ghost"
                  className="h-7 shrink-0 px-2 text-xs"
                  aria-label={`Use default for ${sender.address}`}
                  onClick={() => props.onResetSender(sender.address)}
                >
                  Use default
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="notify-conversations">
        <h3 id="notify-conversations" className="text-sm font-semibold">
          Conversations
        </h3>
        {props.conversations === null ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : props.conversations.length === 0 ? (
          <p className="text-sm text-muted">
            No conversations with reply notifications. Turn them on with "Watch replies" in the
            reader.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
            {props.conversations.map((conversation) => (
              <li
                key={conversation.id}
                aria-label={conversation.subject || "(no subject)"}
                className="flex items-center gap-3 px-4 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {conversation.subject || "(no subject)"}
                  </div>
                  <div className="truncate text-xs text-muted">{accountEmail(conversation)}</div>
                </div>
                <Button
                  variant="ghost"
                  className="h-7 shrink-0 px-2 text-xs"
                  aria-label={`Stop notifying about ${conversation.subject || "(no subject)"}`}
                  onClick={() => props.onUnwatch(conversation.id)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function NotificationsSection() {
  const device = useDeviceNotifications();
  const settings = AsyncResult.getOrElse(useAtomValue(settingsAtom), () => null);
  const senders = AsyncResult.getOrElse(useAtomValue(customNotifyAtom), () => null);
  const conversations = AsyncResult.getOrElse(useAtomValue(watchedAtom), () => null);
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => []);
  const agentAvailable = useDefaultProvider() !== null;
  const managedOn = useManagedOn();
  const update = useAtomSet(updateSettingsAtom, { mode: "promiseExit" });
  const setNotify = useAtomSet(setNotifyAtom, { mode: "promiseExit" });
  const unwatch = useAtomSet(unwatchAtom, { mode: "promiseExit" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async <A,>(
    effect: () => Promise<Exit.Exit<A, { readonly message: string }>>,
    fallback: string,
  ) => {
    setSaving(true);
    setError(null);
    const exit = await effect();
    setSaving(false);
    if (Exit.isFailure(exit)) {
      const failure = Cause.findErrorOption(exit.cause);
      setError(failure._tag === "Some" ? failure.value.message : fallback);
    }
  };

  return (
    <NotificationsForm
      device={device}
      settings={settings?.notifications ?? null}
      senders={senders?.senders ?? null}
      conversations={conversations}
      accounts={accounts}
      agentAvailable={agentAvailable}
      saving={saving}
      error={error}
      managedOn={managedOn}
      onDevice={(enabled) => void device.setOn(enabled)}
      onChange={(patch) =>
        void run(
          () =>
            update({ payload: { patch: { notifications: patch } }, reactivityKeys: ["settings"] }),
          "Could not save the setting",
        )
      }
      onResetSender={(address) =>
        void run(
          () =>
            setNotify({
              payload: { addresses: [address], notify: "default" },
              reactivityKeys: senderKeys,
            }),
          "Could not reset sender alerts",
        )
      }
      onUnwatch={(id) =>
        void run(
          () => unwatch({ payload: { id }, reactivityKeys: ["watched"] }),
          "Could not remove the conversation",
        )
      }
    />
  );
}

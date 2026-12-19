import { useAtomValue } from "@effect/atom-react";
import { lazy, Suspense, useState } from "react";
import { loadChunk } from "../../lib/homeScreen.ts";
import { useSettingsSection } from "../../lib/settingsRoute.ts";
import { focusReplyAtom } from "../../state/replyLater.ts";

const SettingsOverlay = lazy(() =>
  loadChunk(() => import("../settings/SettingsOverlay.tsx")).then((module) => ({
    default: module.SettingsOverlay,
  })),
);

const FocusReply = lazy(() =>
  loadChunk(() => import("../mail/FocusReply.tsx")).then((module) => ({
    default: module.FocusReply,
  })),
);

const AssistantPanel = lazy(() =>
  loadChunk(() => import("../assistant/AssistantPanel.tsx")).then((module) => ({
    default: module.AssistantPanel,
  })),
);

const AddAccountDialog = lazy(() =>
  loadChunk(() => import("../mail/AddAccountDialog.tsx")).then((module) => ({
    default: module.AddAccountDialog,
  })),
);

export const useOpenedOnce = (open: boolean) => {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return open || opened;
};

export function LoadingOverlay() {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40">
      <p className="rounded-md bg-surface-raised px-4 py-2 text-sm text-muted shadow" role="status">
        Loading…
      </p>
    </div>
  );
}

export function LazySettingsOverlay() {
  const opened = useOpenedOnce(useSettingsSection() !== null);
  return opened ? (
    <Suspense fallback={<LoadingOverlay />}>
      <SettingsOverlay />
    </Suspense>
  ) : null;
}

export function LazyFocusReply() {
  const opened = useOpenedOnce(useAtomValue(focusReplyAtom) !== null);
  return opened ? (
    <Suspense fallback={<LoadingOverlay />}>
      <FocusReply />
    </Suspense>
  ) : null;
}

export function LazyAssistantPanel(props: {
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const opened = useOpenedOnce(props.open);
  return opened ? (
    <Suspense
      fallback={
        <p className="p-6 text-sm text-muted" role="status">
          Loading…
        </p>
      }
    >
      <AssistantPanel onClose={props.onClose} />
    </Suspense>
  ) : null;
}

export function LazyAddAccountDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const opened = useOpenedOnce(props.open);
  return opened ? (
    <Suspense fallback={props.open ? <LoadingOverlay /> : null}>
      <AddAccountDialog open={props.open} onOpenChange={props.onOpenChange} />
    </Suspense>
  ) : null;
}

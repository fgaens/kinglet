import { useAtom, useAtomMount, useAtomValue } from "@effect/atom-react";
import { ComposeDialog } from "./components/mail/ComposeDialog.tsx";
import { DraftList } from "./components/mail/DraftList.tsx";
import { FeedView } from "./components/mail/FeedView.tsx";
import { MessageMenuHost } from "./components/mail/MessageContextMenu.tsx";
import { PaperTrailView } from "./components/mail/PaperTrailView.tsx";
import { FollowUpList } from "./components/mail/FollowUpList.tsx";
import { MessageList } from "./components/mail/MessageList.tsx";
import { Reader } from "./components/mail/Reader.tsx";
import { ScreenerView } from "./components/mail/ScreenerView.tsx";
import { SnoozeMenu } from "./components/mail/SnoozeMenu.tsx";
import { Sidebar } from "./components/mail/Sidebar.tsx";
import { AppShell, type Pane } from "./components/shell/AppShell.tsx";
import {
  LazyAssistantPanel,
  LazyFocusReply,
  LazySenderOptions,
  LazySettingsOverlay,
} from "./components/shell/LazyParts.tsx";
import { Notice } from "./components/shell/Notice.tsx";
import { SignInNotice } from "./components/shell/SignInNotice.tsx";
import { useConnectionWatch } from "./hooks/useConnection.ts";
import { useDesktopNotifications } from "./hooks/useDesktopNotifications.ts";
import { useDraftCopies, useReopenDraft } from "./hooks/useDrafts.ts";
import { useAssistantAllowed } from "./hooks/useDevice.ts";
import { useMailShortcuts } from "./hooks/useMailShortcuts.ts";
import { useMessageActions } from "./hooks/useMessageActions.ts";
import { useMessageLink } from "./hooks/useMessageLink.ts";
import { useScreenerActions } from "./hooks/useScreenerActions.ts";
import { useSearch } from "./hooks/useSearch.ts";
import { agentEventsAtom, assistantOpenAtom } from "./state/agents.ts";
import { environmentEventsAtom } from "./state/environment.ts";
import { draftsAtom, listViewAtom, mailEventsAtom, selectedScopeAtom } from "./state/mail.ts";
import { settingsEventsAtom } from "./state/settings.ts";

function AgentEvents() {
  useAtomMount(agentEventsAtom);
  return null;
}

export function App() {
  useAtomMount(mailEventsAtom);
  useAtomMount(draftsAtom);
  useAtomMount(settingsEventsAtom);
  useAtomMount(environmentEventsAtom);
  useDesktopNotifications();
  useMessageLink();
  useConnectionWatch();
  useDraftCopies();
  useReopenDraft();
  const [assistantOpenValue, setAssistantOpen] = useAtom(assistantOpenAtom);
  const assistantAllowed = useAssistantAllowed();
  const assistantOpen = assistantAllowed && assistantOpenValue;
  const ask = (navigate: (pane: Pane) => void) =>
    assistantAllowed
      ? () => {
          setAssistantOpen(true);
          navigate("assistant");
        }
      : null;
  const actions = useMessageActions();
  const listView = useAtomValue(listViewAtom);
  const screener = useScreenerActions();
  const scope = useAtomValue(selectedScopeAtom);
  const destination =
    listView === "messages" && scope._tag === "destination" ? scope.destination : null;
  const search = useSearch();
  useMailShortcuts(actions, screener, search);
  return (
    <>
      <AppShell
        sidebar={(navigate) => (
          <Sidebar onCompose={actions.compose} onNavigate={() => navigate("list")} />
        )}
        list={(navigate) =>
          listView === "followUps" ? (
            <FollowUpList onShowFolders={() => navigate("sidebar")} />
          ) : listView === "drafts" ? (
            <DraftList onShowFolders={() => navigate("sidebar")} />
          ) : screener !== null ? (
            <ScreenerView
              view={listView === "screenedOut" ? "denied" : "pending"}
              actions={screener}
              onShowFolders={() => navigate("sidebar")}
              onOpenMessage={() => navigate("reader")}
            />
          ) : destination === "feed" ? (
            <FeedView
              actions={actions}
              onShowFolders={() => navigate("sidebar")}
              onAsk={ask(navigate)}
            />
          ) : destination === "paperTrail" ? (
            <PaperTrailView
              destination={destination}
              onShowFolders={() => navigate("sidebar")}
              onOpenMessage={() => navigate("reader")}
            />
          ) : (
            <MessageList
              onShowFolders={() => navigate("sidebar")}
              onOpenMessage={() => navigate("reader")}
              onCompose={actions.compose}
            />
          )
        }
        reader={(navigate) => (
          <Reader actions={actions} onBack={() => navigate("list")} onAsk={ask(navigate)} />
        )}
        assistantOpen={assistantOpen}
        wideList={destination === "feed"}
        assistant={(navigate) =>
          assistantAllowed ? (
            <LazyAssistantPanel
              open={assistantOpen}
              onClose={() => {
                setAssistantOpen(false);
                navigate("list");
              }}
            />
          ) : null
        }
      />
      {assistantAllowed ? <AgentEvents /> : null}
      <SnoozeMenu actions={actions} />
      <LazySenderOptions actions={actions} />
      <ComposeDialog />
      <MessageMenuHost />
      <LazyFocusReply />
      <LazySettingsOverlay />
      <Notice />
      <SignInNotice />
    </>
  );
}

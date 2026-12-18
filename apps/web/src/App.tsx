import { useAtom, useAtomMount, useAtomValue } from "@effect/atom-react";
import { AssistantPanel } from "./components/assistant/AssistantPanel.tsx";
import { ComposeDialog } from "./components/mail/ComposeDialog.tsx";
import { FeedView } from "./components/mail/FeedView.tsx";
import { FocusReply } from "./components/mail/FocusReply.tsx";
import { MessageMenuHost } from "./components/mail/MessageContextMenu.tsx";
import { PaperTrailView } from "./components/mail/PaperTrailView.tsx";
import { FollowUpList } from "./components/mail/FollowUpList.tsx";
import { MessageList } from "./components/mail/MessageList.tsx";
import { Reader } from "./components/mail/Reader.tsx";
import { ScreenerView } from "./components/mail/ScreenerView.tsx";
import { Sidebar } from "./components/mail/Sidebar.tsx";
import { SettingsOverlay } from "./components/settings/SettingsOverlay.tsx";
import { AppShell } from "./components/shell/AppShell.tsx";
import { Notice } from "./components/shell/Notice.tsx";
import { SignInNotice } from "./components/shell/SignInNotice.tsx";
import { useDesktopNotifications } from "./hooks/useDesktopNotifications.ts";
import { useMailShortcuts } from "./hooks/useMailShortcuts.ts";
import { useMessageActions } from "./hooks/useMessageActions.ts";
import { useScreenerActions } from "./hooks/useScreenerActions.ts";
import { useSearch } from "./hooks/useSearch.ts";
import { agentEventsAtom, assistantOpenAtom } from "./state/agents.ts";
import { environmentEventsAtom } from "./state/environment.ts";
import { listViewAtom, mailEventsAtom, selectedScopeAtom } from "./state/mail.ts";
import { settingsEventsAtom } from "./state/settings.ts";

export function App() {
  useAtomMount(mailEventsAtom);
  useAtomMount(agentEventsAtom);
  useAtomMount(settingsEventsAtom);
  useAtomMount(environmentEventsAtom);
  useDesktopNotifications();
  const [assistantOpen, setAssistantOpen] = useAtom(assistantOpenAtom);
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
        sidebar={(navigate) => <Sidebar onNavigate={() => navigate("list")} />}
        list={(navigate) =>
          listView === "followUps" ? (
            <FollowUpList onShowFolders={() => navigate("sidebar")} />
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
              onAsk={() => {
                setAssistantOpen(true);
                navigate("assistant");
              }}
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
          <Reader
            actions={actions}
            onBack={() => navigate("list")}
            onAsk={() => {
              setAssistantOpen(true);
              navigate("assistant");
            }}
          />
        )}
        assistantOpen={assistantOpen}
        wideList={destination === "feed"}
        assistant={(navigate) => (
          <AssistantPanel
            onClose={() => {
              setAssistantOpen(false);
              navigate("list");
            }}
          />
        )}
      />
      <ComposeDialog />
      <MessageMenuHost />
      <FocusReply />
      <SettingsOverlay />
      <Notice />
      <SignInNotice />
    </>
  );
}

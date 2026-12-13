import { useAtom, useAtomMount, useAtomValue } from "@effect/atom-react";
import { AssistantPanel } from "./components/assistant/AssistantPanel.tsx";
import { ComposeDialog } from "./components/mail/ComposeDialog.tsx";
import { FollowUpList } from "./components/mail/FollowUpList.tsx";
import { MessageList } from "./components/mail/MessageList.tsx";
import { Reader } from "./components/mail/Reader.tsx";
import { ScreenerView } from "./components/mail/ScreenerView.tsx";
import { Sidebar } from "./components/mail/Sidebar.tsx";
import { SettingsOverlay } from "./components/settings/SettingsOverlay.tsx";
import { AppShell } from "./components/shell/AppShell.tsx";
import { Notice } from "./components/shell/Notice.tsx";
import { useDesktopNotifications } from "./hooks/useDesktopNotifications.ts";
import { useMailShortcuts } from "./hooks/useMailShortcuts.ts";
import { useMessageActions } from "./hooks/useMessageActions.ts";
import { useScreenerActions } from "./hooks/useScreenerActions.ts";
import { agentEventsAtom, assistantOpenAtom } from "./state/agents.ts";
import { listViewAtom, mailEventsAtom } from "./state/mail.ts";
import { settingsEventsAtom } from "./state/settings.ts";

export function App() {
  useAtomMount(mailEventsAtom);
  useAtomMount(agentEventsAtom);
  useAtomMount(settingsEventsAtom);
  useDesktopNotifications();
  const [assistantOpen, setAssistantOpen] = useAtom(assistantOpenAtom);
  const actions = useMessageActions();
  const listView = useAtomValue(listViewAtom);
  const screener = useScreenerActions();
  useMailShortcuts(actions, screener);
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
      <SettingsOverlay />
      <Notice />
    </>
  );
}

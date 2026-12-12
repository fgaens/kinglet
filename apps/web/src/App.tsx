import { useAtomMount } from "@effect/atom-react";
import { ComposeDialog } from "./components/mail/ComposeDialog.tsx";
import { MessageList } from "./components/mail/MessageList.tsx";
import { Reader } from "./components/mail/Reader.tsx";
import { Sidebar } from "./components/mail/Sidebar.tsx";
import { AppShell } from "./components/shell/AppShell.tsx";
import { Notice } from "./components/shell/Notice.tsx";
import { useMailShortcuts } from "./hooks/useMailShortcuts.ts";
import { useMessageActions } from "./hooks/useMessageActions.ts";
import { mailEventsAtom } from "./state/mail.ts";

export function App() {
  useAtomMount(mailEventsAtom);
  const actions = useMessageActions();
  useMailShortcuts(actions);
  return (
    <>
      <AppShell
        sidebar={(navigate) => <Sidebar onNavigate={() => navigate("list")} />}
        list={(navigate) => (
          <MessageList
            onShowFolders={() => navigate("sidebar")}
            onOpenMessage={() => navigate("reader")}
            onCompose={actions.compose}
          />
        )}
        reader={(navigate) => <Reader actions={actions} onBack={() => navigate("list")} />}
      />
      <ComposeDialog />
      <Notice />
    </>
  );
}

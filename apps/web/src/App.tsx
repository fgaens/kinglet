import { useAtomMount } from "@effect/atom-react";
import { MessageList } from "./components/mail/MessageList.tsx";
import { Reader } from "./components/mail/Reader.tsx";
import { Sidebar } from "./components/mail/Sidebar.tsx";
import { AppShell } from "./components/shell/AppShell.tsx";
import { mailEventsAtom } from "./state/mail.ts";

export function App() {
  useAtomMount(mailEventsAtom);
  return (
    <AppShell
      sidebar={(navigate) => <Sidebar onNavigate={() => navigate("list")} />}
      list={(navigate) => (
        <MessageList
          onShowFolders={() => navigate("sidebar")}
          onOpenMessage={() => navigate("reader")}
        />
      )}
      reader={(navigate) => <Reader onBack={() => navigate("list")} />}
    />
  );
}

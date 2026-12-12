import { Inbox, Menu } from "lucide-react";
import { AppShell } from "./components/shell/AppShell.tsx";

export function App() {
  return (
    <AppShell
      sidebar={(navigate) => (
        <nav className="px-2 py-1">
          <button
            type="button"
            onClick={() => navigate("list")}
            className="flex w-full items-center gap-2 rounded-md bg-accent-soft px-2 py-1.5 text-sm font-medium"
          >
            <Inbox className="size-4" /> Inbox
          </button>
        </nav>
      )}
      list={(navigate) => (
        <>
          <header className="flex h-12 items-center gap-2 border-b border-border px-4">
            <button
              type="button"
              aria-label="Show folders"
              className="md:hidden"
              onClick={() => navigate("sidebar")}
            >
              <Menu className="size-5" />
            </button>
            <h1 className="text-sm font-semibold">Inbox</h1>
          </header>
          <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted">
            No accounts yet.
          </div>
        </>
      )}
      reader={() => (
        <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted">
          Select a message to read it.
        </div>
      )}
    />
  );
}

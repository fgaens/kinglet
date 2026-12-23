import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";

interface PendingEdit {
  readonly modal: boolean;
  readonly busy: boolean;
  readonly save: () => Promise<string | null>;
}

interface EditScope {
  readonly edits: Map<string, PendingEdit>;
  readonly parent: EditScope | null;
}
const EditContext = createContext<EditScope | null>(null);

export function usePendingEdit(
  label: string,
  dirty: boolean,
  busy: boolean,
  save: PendingEdit["save"],
) {
  const scope = useContext(EditContext);
  useLayoutEffect(() => {
    if (!scope || (!dirty && !busy)) return;
    const edit = { busy, save, modal: scope.parent !== null };
    scope.edits.set(label, edit);
    scope.parent?.edits.set(label, edit);
    return () => {
      scope.edits.delete(label);
      scope.parent?.edits.delete(label);
    };
  });
}

export function usePendingEdits() {
  const parent = useContext(EditContext);
  const [scope] = useState<EditScope>(() => ({ edits: new Map(), parent }));
  const { edits } = scope;
  const [closing, setClosing] = useState<(() => void) | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestClose = (close: () => void) => {
    if (saving || closing !== null) return;
    if (!edits.size) {
      close();
      return;
    }
    setError(null);
    setClosing(() => close);
  };
  const finish = () => {
    edits.clear();
    setClosing(null);
    closing?.();
  };
  const save = async () => {
    const pending = [...edits.values()];
    if (pending.some((edit) => edit.busy)) {
      setError("Wait for the current edit to finish, then try again.");
      return;
    }
    setSaving(true);
    for (const edit of pending) {
      const failure = await edit.save();
      if (failure !== null) {
        setSaving(false);
        setError(failure);
        return;
      }
    }
    setSaving(false);
    finish();
  };
  const wrap = (children: ReactNode) => (
    <EditContext.Provider value={scope}>
      {children}
      <Dialog
        open={closing !== null}
        title="Save changes?"
        width="max-w-md"
        onOpenChange={(open) => {
          if (!open && !saving) setClosing(null);
        }}
      >
        <p className="mb-4 text-sm text-muted">{[...edits.keys()].join(" and ")}</p>
        {error ? (
          <p role="alert" className="mb-3 text-sm text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={saving} variant="ghost" onClick={() => setClosing(null)}>
            Keep editing
          </Button>
          <Button disabled={saving} variant="danger" onClick={finish}>
            Discard
          </Button>
          <Button disabled={saving} variant="primary" onClick={() => void save()}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </Dialog>
    </EditContext.Provider>
  );
  return { requestClose, wrap, edits };
}

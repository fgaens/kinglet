export function ManagedNote(props: { readonly text: string }) {
  return (
    <p className="rounded-lg border border-border bg-surface-raised px-4 py-3 text-sm text-muted">
      {props.text}
    </p>
  );
}

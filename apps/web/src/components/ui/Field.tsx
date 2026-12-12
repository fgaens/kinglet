import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

export function Field(props: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{props.label}</span>
      {props.children}
      {props.hint === undefined ? null : <span className="text-xs text-muted">{props.hint}</span>}
    </label>
  );
}

const control =
  "h-9 rounded-md border border-border bg-surface-raised px-2.5 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20";

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${control} ${className}`} {...props} />;
}

export function Select({ className = "", ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`${control} ${className}`} {...props} />;
}

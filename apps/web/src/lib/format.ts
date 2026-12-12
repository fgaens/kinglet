import type { Address } from "@kinglet/contracts";

export const displayName = (address: Address | undefined) =>
  address === undefined
    ? "(unknown sender)"
    : address.name.trim() !== ""
      ? address.name
      : address.address;

export const formatListDate = (iso: string, now = new Date()) => {
  const date = new Date(iso);
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  }
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};

export const formatFullDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export const formatAddressList = (list: ReadonlyArray<Address>) =>
  list
    .map((address) => (address.name ? `${address.name} <${address.address}>` : address.address))
    .join(", ");

export const formatBytes = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

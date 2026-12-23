import { isAppUrl } from "./navigation.ts";

const allowedPermissions = new Set([
  "notifications",
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
  "media",
]);

export const permits = (permission: string, url: string, appOrigin: string) =>
  isAppUrl(url, appOrigin) && allowedPermissions.has(permission);

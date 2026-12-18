import { existsSync, readFileSync, rmSync } from "node:fs";
import { failureFile, writePreference } from "./profile.ts";

export type FailureReason =
  | "Starting"
  | "Profile in use"
  | "Profile missing or changed"
  | "Startup failed"
  | "Host stopped unexpectedly";
export interface Attempt {
  id: string;
  count: number;
  at: string;
  reason: FailureReason;
}
export function lastAttempt(id: string): Attempt | null {
  if (!existsSync(failureFile())) return null;
  const attempt = JSON.parse(readFileSync(failureFile(), "utf8"));
  return attempt?.id === id ? attempt : null;
}
export function recordAttempt(id: string, count: number, reason: FailureReason) {
  writePreference(failureFile(), { id, count, reason, at: new Date().toISOString() });
}
export function clearAttempts() {
  rmSync(failureFile(), { force: true });
}
export function beginAttempt(id: string) {
  const previous = lastAttempt(id);
  const count = previous?.count ?? 0;
  if (count >= 3) {
    if (previous?.reason === "Starting") recordAttempt(id, count, "Host stopped unexpectedly");
    return null;
  }
  recordAttempt(id, count + 1, "Starting");
  return count + 1;
}

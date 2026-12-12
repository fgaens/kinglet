import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";
import { MessageId } from "./ids.ts";

export const Snooze = Schema.Struct({
  messageId: MessageId,
  until: IsoDateTime,
});
export type Snooze = typeof Snooze.Type;

export interface SnoozeOption {
  readonly id: "later" | "tomorrow" | "weekend" | "nextWeek";
  readonly label: string;
  readonly until: Date;
}

const at = (base: Date, dayOffset: number, hour: number) =>
  new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, hour, 0, 0, 0);

export const snoozeOptions = (now: Date): ReadonlyArray<SnoozeOption> => {
  const day = now.getDay();
  const options: Array<SnoozeOption> = [];
  if (now.getHours() < 18) {
    const later = new Date(now.getTime() + 3 * 60 * 60 * 1000);
    later.setMinutes(0, 0, 0);
    options.push({ id: "later", label: "Later today", until: later });
  }
  options.push({ id: "tomorrow", label: "Tomorrow", until: at(now, 1, 8) });
  if (day >= 1 && day <= 4) {
    options.push({ id: "weekend", label: "This weekend", until: at(now, 6 - day, 9) });
  }
  options.push({ id: "nextWeek", label: "Next week", until: at(now, (8 - day) % 7 || 7, 8) });
  return options;
};

import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";

export const ServerInfo = Schema.Struct({
  version: Schema.String,
  dataDir: Schema.String,
  startedAt: IsoDateTime,
});
export type ServerInfo = typeof ServerInfo.Type;

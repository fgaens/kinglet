import * as Schema from "effect/Schema";

export const IsoDateTime = Schema.String.pipe(Schema.brand("IsoDateTime"));
export type IsoDateTime = typeof IsoDateTime.Type;

export const TrimmedNonEmptyString = Schema.Trimmed.pipe(Schema.check(Schema.isNonEmpty()));

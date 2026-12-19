export type Layout = "compact" | "wide";

export const COMPACT_QUERY = "(max-width: 599px), (max-width: 1023px) and (pointer: coarse)";

const compactQuery = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(COMPACT_QUERY)
    : null;

export const currentLayout = (): Layout => (compactQuery()?.matches === true ? "compact" : "wide");

export const isCompact = () => currentLayout() === "compact";

export const subscribeLayout = (onChange: () => void) => {
  const query = compactQuery();
  if (query === null) return () => undefined;
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

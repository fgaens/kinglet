export type ResizablePane = "sidebar" | "list" | "assistant";
export type PaneWidths = Readonly<Record<ResizablePane, number>>;

export const PANE_WIDTHS_KEY = "kinglet.paneWidths";
export const MIN_READER_WIDTH = 288;

export const paneLimits: Readonly<
  Record<ResizablePane, { readonly min: number; readonly max: number; readonly initial: number }>
> = {
  sidebar: { min: 180, max: 400, initial: 240 },
  list: { min: 280, max: 720, initial: 384 },
  assistant: { min: 300, max: 720, initial: 420 },
};

export const defaultPaneWidths: PaneWidths = {
  sidebar: paneLimits.sidebar.initial,
  list: paneLimits.list.initial,
  assistant: paneLimits.assistant.initial,
};

export const clampPaneWidth = (pane: ResizablePane, width: number, available = Infinity) => {
  const { min, max } = paneLimits[pane];
  return Math.round(Math.max(min, Math.min(width, max, available)));
};

export const parsePaneWidths = (raw: string | null): PaneWidths => {
  if (raw === null) return defaultPaneWidths;
  try {
    const stored: unknown = JSON.parse(raw);
    const widthOf = (pane: ResizablePane) => {
      const width =
        typeof stored === "object" && stored !== null ? Reflect.get(stored, pane) : undefined;
      return typeof width === "number" && Number.isFinite(width)
        ? clampPaneWidth(pane, width)
        : defaultPaneWidths[pane];
    };
    return { sidebar: widthOf("sidebar"), list: widthOf("list"), assistant: widthOf("assistant") };
  } catch {
    return defaultPaneWidths;
  }
};

export const loadPaneWidths = () => {
  try {
    return parsePaneWidths(window.localStorage.getItem(PANE_WIDTHS_KEY));
  } catch {
    return defaultPaneWidths;
  }
};

export const storePaneWidths = (widths: PaneWidths) => {
  try {
    window.localStorage.setItem(PANE_WIDTHS_KEY, JSON.stringify(widths));
  } catch {
    return;
  }
};

import { useRef, useState, type CSSProperties } from "react";
import {
  clampPaneWidth,
  defaultPaneWidths,
  loadPaneWidths,
  MIN_READER_WIDTH,
  paneLimits,
  storePaneWidths,
  type PaneWidths,
  type ResizablePane,
} from "../lib/paneWidths.ts";

const resizablePanes: ReadonlyArray<ResizablePane> = ["sidebar", "list", "assistant"];

const widthVariable = (pane: ResizablePane) => `--${pane}-width`;

export interface PaneResize {
  readonly move: (delta: number) => void;
  readonly finish: () => void;
}

export function usePaneWidths() {
  const shellRef = useRef<HTMLDivElement>(null);
  const [widths, setWidths] = useState(loadPaneWidths);

  const style: Record<string, string> = {};
  for (const pane of resizablePanes) style[widthVariable(pane)] = `${widths[pane]}px`;

  const commit = (next: PaneWidths) => {
    setWidths(next);
    storePaneWidths(next);
  };

  const begin = (pane: ResizablePane): PaneResize => {
    const shell = shellRef.current;
    const widthOf = (selector: string) =>
      shell?.querySelector<HTMLElement>(selector)?.offsetWidth ?? 0;
    const measured = (other: ResizablePane) => {
      const resizable = widthOf(`[data-pane="${other}"] > [role="separator"]`) > 0;
      return resizable ? widthOf(`[data-pane="${other}"]`) : widths[other];
    };
    const start: PaneWidths = {
      sidebar: measured("sidebar"),
      list: measured("list"),
      assistant: measured("assistant"),
    };
    const fluid = [
      { width: widthOf('[data-pane="reader"]'), min: MIN_READER_WIDTH },
      ...resizablePanes
        .filter((other) => widthOf(`[data-pane="${other}"] > [role="separator"]`) === 0)
        .map((other) => ({
          width: widthOf(`[data-pane="${other}"]`),
          min: paneLimits[other].min,
        })),
    ].find((candidate) => candidate.width > 0);
    const available =
      fluid === undefined ? Infinity : start[pane] + Math.max(0, fluid.width - fluid.min);
    let current: PaneWidths | null = null;
    return {
      move: (delta) => {
        const next = { ...start, [pane]: clampPaneWidth(pane, start[pane] + delta, available) };
        for (const other of resizablePanes) {
          shell?.style.setProperty(widthVariable(other), `${next[other]}px`);
        }
        current = next;
      },
      finish: () => {
        if (current !== null) commit(current);
      },
    };
  };

  const nudge = (pane: ResizablePane, delta: number) => {
    const resize = begin(pane);
    resize.move(delta);
    resize.finish();
  };

  const reset = (pane: ResizablePane) => commit({ ...widths, [pane]: defaultPaneWidths[pane] });

  return { shellRef, widths, style: style as CSSProperties, begin, nudge, reset };
}

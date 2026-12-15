import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { PaneResize, usePaneWidths } from "../../hooks/usePaneWidths.ts";
import { paneLimits, type ResizablePane } from "../../lib/paneWidths.ts";

const KEYBOARD_STEP = 16;

export function PaneResizer(props: {
  readonly pane: ResizablePane;
  readonly label: string;
  readonly edge: "left" | "right";
  readonly panes: Pick<ReturnType<typeof usePaneWidths>, "widths" | "begin" | "nudge" | "reset">;
  readonly className: string;
}) {
  const { pane, panes } = props;
  const drag = useRef<{ readonly x: number; readonly resize: PaneResize } | null>(null);
  const direction = props.edge === "right" ? 1 : -1;

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, resize: panes.begin(pane) };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current === null) return;
    drag.current.resize.move((event.clientX - drag.current.x) * direction);
  };
  const end = () => {
    drag.current?.resize.finish();
    drag.current = null;
  };
  const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    panes.nudge(pane, (event.key === "ArrowRight" ? KEYBOARD_STEP : -KEYBOARD_STEP) * direction);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuenow={panes.widths[pane]}
      aria-valuemin={paneLimits[pane].min}
      aria-valuemax={paneLimits[pane].max}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={nudge}
      onDoubleClick={() => panes.reset(pane)}
      className={`absolute inset-y-0 z-10 hidden w-2 cursor-col-resize touch-none outline-none select-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 hover:after:bg-accent focus-visible:after:bg-accent active:after:bg-accent ${
        props.edge === "right" ? "-right-1" : "-left-1"
      } ${props.className}`}
    />
  );
}

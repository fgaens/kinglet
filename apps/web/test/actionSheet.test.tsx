import { RegistryProvider } from "@effect/atom-react";
import type { IsoDateTime, MessageDetail, MessageSummary } from "@kinglet/contracts";
import { AsyncResult, type Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionSheet } from "../src/components/mail/ActionSheet.tsx";
import { MessageMenuContent } from "../src/components/mail/MessageContextMenu.tsx";
import { MessageRow } from "../src/components/mail/MessageList.tsx";
import { BottomBar, Reader } from "../src/components/mail/Reader.tsx";
import { SortingLine } from "../src/components/mail/SortingStatus.tsx";
import { FoldersButton } from "../src/components/shell/CompactNav.tsx";
import { Button, IconButton } from "../src/components/ui/Button.tsx";
import { LONG_PRESS_MS } from "../src/hooks/useLongPress.ts";
import type { MessageActions } from "../src/hooks/useMessageActions.ts";
import {
  mailboxesAtom,
  messageDetailAtom,
  selectedMessageIdAtom,
  triageAtom,
} from "../src/state/mail.ts";
import { replyLaterAtom } from "../src/state/replyLater.ts";
import { fakeActions, lunchSummary } from "./support/fakeActions.ts";
import { resetViewport, setViewport, viewports } from "./support/viewport.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const now = new Date("2026-12-18T09:00:00.000Z" as IsoDateTime);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  resetViewport();
});

const render = (element: ReactNode) =>
  act(() => root.render(<RegistryProvider>{element}</RegistryProvider>));

const flush = () => act(() => vi.runOnlyPendingTimers());

const pointer = (element: Element, type: string, init: MouseEventInit = {}) =>
  act(() => {
    element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
  });

const sheet = () => document.querySelector<HTMLElement>('[data-sheet="actions"]');

const sheetLabels = () =>
  [...(sheet()?.querySelectorAll<HTMLButtonElement>("li button") ?? [])].map((button) =>
    button.textContent?.trim(),
  );

const sheetButton = (label: string) =>
  [...(sheet()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
    (button) => button.textContent?.trim().startsWith(label) === true,
  )!;

const menuItems = () => [...document.querySelectorAll('[role="menu"] [role^="menuitem"]')];

const rowWith = (
  actions: MessageActions,
  extra: { readonly onOpen?: () => void; readonly onToggleReplyLater?: () => void } = {},
  message: MessageSummary = lunchSummary(),
) => (
  <ul>
    <MessageRow
      message={message}
      selected={false}
      accountColor={null}
      triage={undefined}
      snoozedUntil={undefined}
      onOpen={extra.onOpen ?? vi.fn()}
      onToggleReplyLater={extra.onToggleReplyLater}
      menu={(props) => (
        <MessageMenuContent
          actions={actions}
          inSearch={props.inSearch}
          now={now}
          onOpenMessage={props.onOpenMessage}
          onDeletePermanently={vi.fn()}
        />
      )}
      sheet={(props) => (
        <ActionSheet
          open={props.open}
          onOpenChange={props.onOpenChange}
          actions={actions}
          inSearch={props.inSearch}
          now={now}
          onOpenMessage={props.onOpenMessage}
          onDeletePermanently={vi.fn()}
        />
      )}
    />
  </ul>
);

const rowButton = () => container.querySelector("li > button")!;

const longPress = (element: Element) => {
  pointer(element, "pointerdown", { clientX: 40, clientY: 40 });
  act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
  pointer(element, "pointerup", { clientX: 40, clientY: 40 });
  pointer(element, "click");
};

describe("long press on a row", () => {
  it("opens the sheet with the message's actions and does not open the message", () => {
    setViewport(viewports.phonePortrait);
    const onOpen = vi.fn();
    render(rowWith(fakeActions(), { onOpen }));
    longPress(rowButton());
    flush();
    expect(sheet()).not.toBeNull();
    expect(sheetLabels()).toEqual(
      expect.arrayContaining(["Reply", "Archive", "Snooze", "Add to Reply later", "Delete"]),
    );
    expect(onOpen).not.toHaveBeenCalled();
    expect(menuItems()).toEqual([]);
  });

  it("keeps the row from selecting text or showing the callout", () => {
    setViewport(viewports.phonePortrait);
    render(rowWith(fakeActions()));
    const row = container.querySelector("li")!;
    expect(row.className).toContain("select-none");
    expect(row.className).toContain("touch-callout-none");
  });

  it("opens the message on a short press", () => {
    setViewport(viewports.phonePortrait);
    const onOpen = vi.fn();
    render(rowWith(fakeActions(), { onOpen }));
    pointer(rowButton(), "pointerdown", { clientX: 40, clientY: 40 });
    act(() => vi.advanceTimersByTime(200));
    pointer(rowButton(), "pointerup", { clientX: 40, clientY: 40 });
    pointer(rowButton(), "click");
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(sheet()).toBeNull();
  });

  it("does not open the sheet when the finger scrolls the list", () => {
    setViewport(viewports.phonePortrait);
    render(rowWith(fakeActions()));
    pointer(rowButton(), "pointerdown", { clientX: 40, clientY: 40 });
    pointer(rowButton(), "pointermove", { clientX: 40, clientY: 90 });
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
    expect(sheet()).toBeNull();
  });

  it("runs an action from the sheet and closes it", () => {
    setViewport(viewports.phonePortrait);
    const actions = fakeActions();
    render(rowWith(actions));
    longPress(rowButton());
    act(() => sheetButton("Archive").click());
    flush();
    expect(actions.archive).toHaveBeenCalledOnce();
    expect(sheet()).toBeNull();
  });

  it("shows no Reply later column in compact", () => {
    setViewport(viewports.phonePortrait);
    render(rowWith(fakeActions(), { onToggleReplyLater: vi.fn() }));
    expect(container.querySelector('[aria-label="Add to Reply later"]')).toBeNull();
    expect(rowButton().className).toContain("pr-4");
  });
});

describe("submenus as a second page", () => {
  it("shows the snooze times with Back and snoozes from there", () => {
    setViewport(viewports.phonePortrait);
    const actions = fakeActions();
    render(rowWith(actions));
    longPress(rowButton());
    act(() => sheetButton("Snooze").click());
    expect(sheet()?.querySelector('[aria-label="Back"]')).not.toBeNull();
    expect(sheetLabels()).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Tomorrow/),
        expect.stringMatching(/^Next week/),
      ]),
    );
    expect(sheetLabels()).not.toContain("Archive");
    act(() => sheet()!.querySelector<HTMLButtonElement>('[aria-label="Back"]')!.click());
    expect(sheetLabels()).toContain("Archive");
    act(() => sheetButton("Snooze").click());
    act(() => sheet()!.querySelector<HTMLButtonElement>("li button")!.click());
    expect(actions.snooze).toHaveBeenCalledWith(expect.any(Date));
  });

  it("moves to a folder from its page", () => {
    setViewport(viewports.phonePortrait);
    const actions = fakeActions();
    render(rowWith(actions));
    longPress(rowButton());
    act(() => sheetButton("Move to folder").click());
    act(() => sheetButton("Receipts").click());
    expect(actions.moveToFolder).toHaveBeenCalledWith("b2");
  });
});

describe("More in the reader", () => {
  it("opens the same sheet for the shown message", () => {
    setViewport(viewports.phonePortrait);
    const actions = fakeActions();
    const detail = {
      summary: lunchSummary(),
      messageIdHeader: "<m1@example.com>",
      inReplyTo: null,
      references: [],
      replyTo: [],
      text: "Can we move lunch to Friday?",
      html: null,
      attachments: [],
      unsubscribe: null,
    } satisfies MessageDetail;
    const values: ReadonlyArray<readonly [Atom.Atom<unknown>, unknown]> = [
      [selectedMessageIdAtom, detail.summary.id],
      [messageDetailAtom(detail.summary.id), AsyncResult.success(detail)],
      [triageAtom, AsyncResult.success([])],
      [replyLaterAtom, AsyncResult.success([])],
      [mailboxesAtom, AsyncResult.success([])],
    ];
    act(() =>
      root.render(
        <RegistryProvider initialValues={values}>
          <Reader actions={actions} onBack={vi.fn()} onAsk={null} />
        </RegistryProvider>,
      ),
    );
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="More"]')!.click());
    expect(sheet()?.textContent).toContain("Lunch on Friday?");
    expect(sheetLabels()).toEqual(
      expect.arrayContaining([
        "Reply",
        "Archive",
        "Snooze",
        "Mute and archive replies",
        "Mark unread",
      ]),
    );
    act(() => sheetButton("Mute and archive replies").click());
    expect(actions.toggleMute).toHaveBeenCalledOnce();
  });
});

describe("touch targets in compact", () => {
  it("gives Kinglet's controls 44px size classes", () => {
    setViewport(viewports.phonePortrait);
    render(
      <>
        <IconButton aria-label="Compose">+</IconButton>
        <Button>Save</Button>
        <SortingLine
          pending={{ count: 2, hold: null, until: null }}
          shown={false}
          onToggle={vi.fn()}
        />
        <FoldersButton onClick={vi.fn()} />
        <BottomBar actions={fakeActions()} onSheet={vi.fn()} onDeletePermanently={vi.fn()} />
      </>,
    );
    const byLabel = (label: string) =>
      container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
    const byText = (text: string) =>
      [...container.querySelectorAll("button")].find((button) => button.textContent === text)!;
    expect(byLabel("Compose").className).toContain("compact:size-11");
    expect(byText("Save").className).toContain("compact:min-h-11");
    expect(byText("Save").className).toContain("compact:min-w-11");
    expect(byText("Show").className).toContain("compact:min-h-11");
    expect(byText("Mailboxes").className).toContain("compact:min-h-11");
    for (const label of ["Archive", "Delete", "Reply", "Add to Reply later", "More"])
      expect(byLabel(label).className).toContain("size-11");
  });

  it("shows the Mailboxes button instead of the narrow-window menu", () => {
    setViewport(viewports.padPortrait);
    render(<FoldersButton onClick={vi.fn()} />);
    expect(container.textContent).toBe("Mailboxes");
    expect(container.querySelector('[aria-label="Show folders"]')).toBeNull();
  });
});

describe("wide windows", () => {
  it("still opens the context menu on a right click at 1280px", () => {
    setViewport(viewports.desktop);
    const onOpen = vi.fn();
    render(rowWith(fakeActions(), { onOpen }));
    act(() => {
      rowButton().dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 10,
          clientY: 10,
        }),
      );
    });
    expect(menuItems().length).toBeGreaterThan(0);
    expect(sheet()).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("keeps the Reply later column and the narrow-window menu button", () => {
    setViewport(viewports.desktop);
    render(
      <>
        {rowWith(fakeActions(), { onToggleReplyLater: vi.fn() })}
        <FoldersButton onClick={vi.fn()} />
      </>,
    );
    expect(container.querySelector('[aria-label="Add to Reply later"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Show folders"]')?.className).toContain(
      "md:hidden",
    );
    expect(container.querySelector("li")?.className).toBe("group flex min-w-0");
  });
});

import { describe, expect, it, vi } from "vitest";
import { shortcutFor } from "../src/hooks/useMailShortcuts.ts";
import type { MessageActions } from "../src/hooks/useMessageActions.ts";

const actions = () =>
  ({
    current: null,
    snoozedUntil: null,
    snooze: vi.fn(),
    unsnooze: vi.fn(),
    openSnooze: vi.fn(),
    currentDestination: null,
    moveSender: vi.fn(),
    openMoveSender: vi.fn(),
    watched: false,
    toggleWatch: vi.fn(),
    senderNotify: "default",
    setSenderNotify: vi.fn(),
    muted: false,
    toggleMute: vi.fn(),
    inReplyLater: false,
    toggleReplyLater: vi.fn(),
    focusReply: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
    archive: vi.fn(),
    trash: vi.fn(),
    toggleFlag: vi.fn(),
    toggleRead: vi.fn(),
    reply: vi.fn(),
    compose: vi.fn(),
    ask: vi.fn(),
    readingAloud: false,
    replyLaterDraft: null,
    openAiDraft: vi.fn(),
    moveToFolder: vi.fn(),
    markJunk: vi.fn(),
    notJunk: vi.fn(),
    folderRole: null,
    archiveRole: null,
    folders: [],
    agentAvailable: false,
    draftWithAgent: vi.fn(),
    discardAiDraft: vi.fn(),
    searchSender: vi.fn(),
    copySender: vi.fn(),
    showInFolder: vi.fn(),
    toggleReadAloud: vi.fn(),
  }) satisfies MessageActions;

const press = (key: string, target: EventTarget | null = document.body, modifiers = {}) => ({
  key,
  target,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...modifiers,
});

describe("shortcutFor", () => {
  it("maps keys to actions", () => {
    const a = actions();
    shortcutFor(press("e"), a)?.();
    shortcutFor(press("#"), a)?.();
    shortcutFor(press("a"), a)?.();
    shortcutFor(press("b"), a)?.();
    shortcutFor(press("m"), a)?.();
    shortcutFor(press("v"), a)?.();
    shortcutFor(press("d"), a)?.();
    shortcutFor(press("l"), a)?.();
    expect(a.toggleReplyLater).toHaveBeenCalledOnce();
    expect(a.openMoveSender).toHaveBeenCalledOnce();
    expect(a.archive).toHaveBeenCalledOnce();
    expect(a.openSnooze).toHaveBeenCalledOnce();
    expect(a.toggleMute).toHaveBeenCalledOnce();
    expect(a.toggleReadAloud).toHaveBeenCalledOnce();
    expect(a.trash).toHaveBeenCalledOnce();
    expect(a.reply).toHaveBeenCalledWith("replyAll");
    expect(shortcutFor(press("x"), a)).toBeNull();
  });

  it("ignores typing in fields, dialogs and modified keys", () => {
    const a = actions();
    const input = document.createElement("input");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const button = document.createElement("button");
    dialog.append(button);
    document.body.append(input, dialog);
    expect(shortcutFor(press("e", input), a)).toBeNull();
    expect(shortcutFor(press("e", button), a)).toBeNull();
    expect(shortcutFor(press("c", document.body, { metaKey: true }), a)).toBeNull();
  });

  it("ignores keys pressed inside an open menu", () => {
    const a = actions();
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    const item = document.createElement("div");
    menu.append(item);
    document.body.append(menu);
    expect(shortcutFor(press("e", item), a)).toBeNull();
  });

  it("repeats navigation but nothing else while a key is held", () => {
    const a = actions();
    expect(shortcutFor(press("e", document.body, { repeat: true }), a)).toBeNull();
    expect(shortcutFor(press("#", document.body, { repeat: true }), a)).toBeNull();
    expect(shortcutFor(press("j", document.body, { repeat: true }), a)).toBe(a.next);
  });
});

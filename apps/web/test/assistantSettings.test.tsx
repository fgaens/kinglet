import { ASSISTANT_INSTRUCTIONS_MAX } from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssistantInstructionsForm } from "../src/components/settings/AssistantSection.tsx";
import { sectionEntries } from "../src/components/settings/SettingsOverlay.tsx";
import { settingsSections } from "../src/lib/settingsRoute.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = (element: ReactNode) => act(() => root.render(element));

const field = () => container.querySelector<HTMLTextAreaElement>("textarea")!;
const saveButton = () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const count = () => container.querySelector("#assistant-instructions-count")?.textContent;

const type = (text: string) =>
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });

const submit = () =>
  act(async () => {
    saveButton().click();
    await Promise.resolve();
  });

describe("Assistant settings section", () => {
  it("sits between Notifications and About", () => {
    expect(settingsSections.slice(-3)).toEqual(["notifications", "assistant", "about"]);
    expect(sectionEntries.assistant.label).toBe("Assistant");
  });

  it("shows a loading note until the settings arrive", () => {
    render(<AssistantInstructionsForm saved={null} onSave={vi.fn()} />);
    expect(container.textContent).toBe("Loading…");
  });

  it("enables Save only while the text differs and counts the characters", () => {
    render(<AssistantInstructionsForm saved="Be brief." onSave={vi.fn()} />);
    expect(field().value).toBe("Be brief.");
    expect(field().maxLength).toBe(ASSISTANT_INSTRUCTIONS_MAX);
    expect(saveButton().disabled).toBe(true);
    expect(count()).toBe("9 / 4000");
    expect(container.textContent).toContain("triage run, reply draft and sender suggestion");
    type("Answer in Dutch.");
    expect(saveButton().disabled).toBe(false);
    expect(count()).toBe("16 / 4000");
    type("Be brief.");
    expect(saveButton().disabled).toBe(true);
  });

  it("saves the typed text and says so", async () => {
    const onSave = vi.fn(async () => null);
    render(<AssistantInstructionsForm saved="" onSave={onSave} />);
    type("Answer in Dutch.");
    await submit();
    expect(onSave).toHaveBeenCalledWith("Answer in Dutch.");
    const check = () => {
      expect(container.querySelector('[role="status"]')?.textContent).toBe("Saved");
      expect(saveButton().disabled).toBe(true);
      expect(field().value).toBe("Answer in Dutch.");
    };
    check();
    render(<AssistantInstructionsForm saved="Answer in Dutch." onSave={onSave} />);
    check();
    type("Answer in Dutch. Be brief.");
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it("keeps the typed text and shows the error when saving fails", async () => {
    const onSave = vi.fn(async () => "Could not save settings: disk full");
    render(<AssistantInstructionsForm saved="" onSave={onSave} />);
    type("Answer in Dutch.");
    await submit();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not save settings: disk full",
    );
    expect(field().value).toBe("Answer in Dutch.");
    expect(saveButton().disabled).toBe(false);
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
});

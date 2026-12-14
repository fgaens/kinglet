import { ASSISTANT_INSTRUCTIONS_MAX } from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AssistantInstructionsForm,
  WritingStyleForm,
  learnedNotice,
  type GenerateResult,
} from "../src/components/settings/AssistantSection.tsx";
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

describe("Writing style field", () => {
  const learnButton = () =>
    [...container.querySelectorAll<HTMLButtonElement>('button[type="button"]')].find((button) =>
      /sent mail/i.test(button.textContent ?? ""),
    )!;
  const press = () =>
    act(async () => {
      learnButton().click();
      await Promise.resolve();
    });
  const styleCount = () => container.querySelector("#assistant-writing-style-count")?.textContent;

  it("puts the learned style in the field as an unsaved edit", async () => {
    const onSave = vi.fn(async () => null);
    const onLearn = vi.fn(async (): Promise<GenerateResult> => ({
      text: "- Writes in Dutch",
      notice: learnedNotice(12),
    }));
    render(<WritingStyleForm saved="" agentAvailable onSave={onSave} onLearn={onLearn} />);
    expect(styleCount()).toBe("0 / 2000");
    expect(saveButton().disabled).toBe(true);
    await press();
    expect(field().value).toBe("- Writes in Dutch");
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "Read 12 sent messages. Check the style and press Save to use it.",
    );
    expect(saveButton().disabled).toBe(false);
    expect(onSave).not.toHaveBeenCalled();
    await submit();
    expect(onSave).toHaveBeenCalledWith("- Writes in Dutch");
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Saved");
  });

  it("counts one message in the singular", () => {
    expect(learnedNotice(1)).toBe("Read 1 sent message. Check the style and press Save to use it.");
  });

  it("disables learning without an agent and says why", () => {
    render(
      <WritingStyleForm
        saved="- Short"
        agentAvailable={false}
        onSave={vi.fn()}
        onLearn={vi.fn()}
      />,
    );
    expect(learnButton().disabled).toBe(true);
    expect(container.textContent).toContain("Sign in to an agent to learn from sent mail.");
  });

  it("keeps the text and shows the error when learning fails", async () => {
    const onLearn = vi.fn(async (): Promise<GenerateResult> => ({
      error: "There is no sent mail to learn from yet",
    }));
    render(<WritingStyleForm saved="- Short" agentAvailable onSave={vi.fn()} onLearn={onLearn} />);
    await press();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "There is no sent mail to learn from yet",
    );
    expect(field().value).toBe("- Short");
    expect(saveButton().disabled).toBe(true);
  });
});

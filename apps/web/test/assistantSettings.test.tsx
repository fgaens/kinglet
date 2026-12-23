import { DEFAULT_SERVER_SETTINGS, ASSISTANT_INSTRUCTIONS_MAX } from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AssistantInstructionsForm,
  AutomationForm,
  WritingStyleForm,
  learnedNotice,
  type GenerateResult,
} from "../src/components/settings/AssistantSection.tsx";
import { sectionEntries } from "../src/components/settings/SettingsOverlay.tsx";
import { usePendingEdits } from "../src/components/settings/PendingEdits.tsx";
import { automationNotice, automationStatus } from "../src/hooks/useAutomationState.ts";
import { settingsGroups } from "../src/lib/settingsRoute.ts";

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
  it("sits under Agents", () => {
    expect(settingsGroups[1]).toEqual({ heading: "Agents", sections: ["assistant", "automation"] });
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

describe("Automation block", () => {
  const switchFor = (id: string) =>
    container.querySelector<HTMLElement>(`[role="switch"][aria-labelledby="${id}-label"]`)!;
  const off = { autoTriage: false, autoDraft: false };

  it("turns on triage and keeps drafting disabled until then", () => {
    const onChange = vi.fn();
    render(
      <AutomationForm
        settings={off}
        state={{ _tag: "ready" }}
        saving={false}
        error={null}
        onChange={onChange}
      />,
    );
    expect(container.textContent).toContain("Kinglet never sends them");
    expect(container.textContent).toContain("90% used");
    expect(container.textContent).toContain("is handled afterwards, up to 7 days back");
    expect(container.textContent).not.toContain("untriaged");
    expect(switchFor("assistant-auto-triage").getAttribute("aria-checked")).toBe("false");
    expect(switchFor("assistant-auto-draft").getAttribute("aria-disabled")).toBe("true");
    act(() => switchFor("assistant-auto-triage").click());
    expect(onChange).toHaveBeenCalledWith({ autoTriage: true });
  });

  it("lets drafting be switched on once triage is on", () => {
    const onChange = vi.fn();
    render(
      <AutomationForm
        settings={{ autoTriage: true, autoDraft: false }}
        state={{ _tag: "ready" }}
        saving={false}
        error={null}
        onChange={onChange}
      />,
    );
    expect(container.querySelector('[role="status"]')).toBeNull();
    act(() => switchFor("assistant-auto-draft").click());
    expect(onChange).toHaveBeenCalledWith({ autoDraft: true });
  });

  it("uses the host's reported hold before inferring a missing sign-in", () => {
    expect(automationStatus({ _tag: "held", hold: { _tag: "agentError" } }, false, null)).toEqual({
      _tag: "paused",
      reason: "The agent reported an error",
    });
    expect(
      automationStatus(
        { _tag: "held", hold: { _tag: "usageLimit", pause: "Daily limit" } },
        true,
        null,
      ),
    ).toEqual({ _tag: "paused", reason: "Daily limit" });
    expect(automationStatus({ _tag: "idle" }, false, null)).toEqual({ _tag: "noAgent" });
  });

  it("says why automation is paused or waiting, only while it is on", () => {
    const paused = { _tag: "paused", reason: "Weekly limit is 92% used" } as const;
    const form = (settings: typeof off, state: Parameters<typeof AutomationForm>[0]["state"]) => (
      <AutomationForm
        settings={settings}
        state={state}
        saving={false}
        error={null}
        onChange={vi.fn()}
      />
    );
    render(form({ autoTriage: true, autoDraft: false }, paused));
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "Paused: Weekly limit is 92% used",
    );
    render(form({ autoTriage: true, autoDraft: false }, { _tag: "noAgent" }));
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "Automation waits until an agent is signed in.",
    );
    render(form(off, paused));
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it("shows a failed save", () => {
    render(
      <AutomationForm
        settings={off}
        state={{ _tag: "ready" }}
        saving={false}
        error="Could not save settings: disk full"
        onChange={vi.fn()}
      />,
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not save settings: disk full",
    );
  });
});

describe("Unsaved settings", () => {
  function GuardedForm(props: {
    onSave: (text: string) => Promise<string | null>;
    onClose: () => void;
  }) {
    const { wrap, requestClose } = usePendingEdits();
    return wrap(
      <>
        <AssistantInstructionsForm saved="" onSave={props.onSave} />
        <button type="button" onClick={() => requestClose(props.onClose)}>
          Exit
        </button>
      </>,
    );
  }
  const click = async (label: string) =>
    act(async () => {
      const button = [...document.querySelectorAll("button")].find(
        (item) => item.textContent === label,
      );
      expect(button).toBeDefined();
      button?.click();
      await Promise.resolve();
    });

  it("keeps edits after a failed save and retries before closing", async () => {
    const onSave = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce("Disk full")
      .mockResolvedValue(null);
    const onClose = vi.fn();
    render(<GuardedForm onClose={onClose} onSave={onSave} />);
    type("Write in Dutch");
    await click("Exit");
    await click("Save changes");
    expect(document.body.textContent).toContain("Disk full");
    expect(onClose).not.toHaveBeenCalled();
    await click("Keep editing");
    expect(field().value).toBe("Write in Dutch");
    await click("Exit");
    await click("Save changes");
    expect(onSave).toHaveBeenLastCalledWith("Write in Dutch");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("allows explicit discard without saving", async () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(<GuardedForm onClose={onClose} onSave={onSave} />);
    type("Unsaved");
    await click("Exit");
    await click("Discard");
    expect(onClose).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("Automation notices", () => {
  const off = DEFAULT_SERVER_SETTINGS.assistant;
  const noAgent = { _tag: "noAgent" } as const;
  it("only reports a block for configured work in the current view", () => {
    const triage = { ...off, autoTriage: true };
    expect(automationNotice(off, noAgent, false)).toBeNull();
    expect(automationNotice(triage, noAgent, true)).toBeNull();
    expect(automationNotice(triage, noAgent, false)).toContain("Sign in");
    expect(automationNotice(triage, { _tag: "ready" }, false)).toBeNull();
    expect(
      automationNotice(
        { ...triage, autoDraft: true },
        { _tag: "paused", reason: "Weekly limit" },
        true,
      ),
    ).toBe("Drafts paused · Weekly limit");
    expect(automationNotice({ ...off, autoDraft: true }, noAgent, true)).toContain(
      "Turn on automatic triage",
    );
  });
});

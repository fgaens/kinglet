import {
  RULE_LEVEL_HINTS,
  RULE_NEVER_SENDS,
  type AccountId,
  type IsoDateTime,
  type MailboxId,
  type MailRule,
  type MailRuleId,
  type RuleFolderScope,
  type ThreadItemId,
} from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserMessageView } from "../src/components/assistant/AssistantPanel.tsx";
import {
  NEW_MAIL_NEEDS_TRIAGE,
  RUN_NEEDS_AGENT,
  RulesForm,
} from "../src/components/settings/RulesSection.tsx";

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

const personal = { id: "a1" as AccountId, email: "jane@example.com", displayName: "Personal" };
const work = { id: "a2" as AccountId, email: "jane@example.org", displayName: "" };
const accounts = [personal, work];

const mailboxes = [
  { id: "m1" as MailboxId, accountId: personal.id, name: "INBOX", role: "inbox" as const },
  { id: "m2" as MailboxId, accountId: personal.id, name: "Archive", role: "archive" as const },
  { id: "m3" as MailboxId, accountId: work.id, name: "INBOX", role: "inbox" as const },
];

const newsletters: MailRule = {
  id: "r1" as MailRuleId,
  name: "Newsletters",
  prompt: "Move newsletters from news@example.org to Trash.",
  accountIds: [],
  level: "cleanup",
  onNewMail: false,
};

const today = new Date(2026, 11, 16, 9, 30);

const form = (
  rules: ReadonlyArray<MailRule> | null,
  overrides: Partial<Parameters<typeof RulesForm>[0]> = {},
) => (
  <RulesForm
    rules={rules}
    accounts={accounts}
    mailboxes={mailboxes}
    agentAvailable
    autoTriage
    today={today}
    newId={() => "r9" as MailRuleId}
    onSave={vi.fn(async () => null)}
    onRun={vi.fn(async () => null)}
    {...overrides}
  />
);

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

const buttonIn = (scope: ParentNode, label: string) =>
  [...scope.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label || candidate.ariaLabel === label,
  );

const labelled = (scope: ParentNode, text: string) =>
  [...scope.querySelectorAll("label")]
    .find((label) => label.textContent?.startsWith(text))
    ?.querySelector("input");

const type = (element: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(() => {
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, text);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });

const click = (element: HTMLElement | null | undefined) => act(() => element?.click());

const submit = async (label: string) => {
  await act(async () => {
    buttonIn(dialog()!, label)?.click();
    await Promise.resolve();
  });
};

const nameField = () => document.querySelector<HTMLInputElement>("#rule-name")!;
const promptField = () => document.querySelector<HTMLTextAreaElement>("#rule-prompt")!;
const newMailSwitch = () =>
  document.querySelector<HTMLElement>('[role="switch"][aria-labelledby="rule-on-new-mail-label"]')!;

describe("Rules list", () => {
  it("shows a loading note and an empty state", () => {
    render(form(null));
    expect(container.textContent).toBe("Loading…");
    render(form([]));
    expect(container.textContent).toContain("No rules yet.");
  });

  it("lists each rule with its level and accounts", () => {
    render(
      form([
        newsletters,
        {
          ...newsletters,
          id: "r2" as MailRuleId,
          name: "Receipts",
          level: "read",
          accountIds: [work.id],
        },
        { ...newsletters, id: "r3" as MailRuleId, name: "Gone", accountIds: ["a7" as AccountId] },
      ]),
    );
    const rows = [...container.querySelectorAll("li")].map(
      (row) => row.querySelector("span")?.textContent,
    );
    expect(rows).toEqual([
      "Newsletters · Clean up · All accounts",
      "Receipts · Read only · jane@example.org",
      "Gone · Clean up · No accounts",
    ]);
  });

  it("adds a rule", async () => {
    const onSave = vi.fn(async (_rules: ReadonlyArray<MailRule>) => null);
    render(form([], { onSave }));
    click(buttonIn(container, "Add rule"));
    expect(dialog()?.textContent).toContain("New rule");
    expect(dialog()?.textContent).toContain(RULE_NEVER_SENDS);
    expect(dialog()?.textContent).toContain(RULE_LEVEL_HINTS.cleanup);
    expect(buttonIn(dialog()!, "Add rule")?.disabled).toBe(true);
    type(nameField(), "Newsletters ");
    type(promptField(), newsletters.prompt);
    expect(dialog()?.textContent).toContain(`${newsletters.prompt.length} / 2000`);
    click(labelled(dialog()!, "Clean up"));
    await submit("Add rule");
    expect(onSave).toHaveBeenCalledWith([{ ...newsletters, id: "r9" }]);
    expect(dialog()).toBeNull();
    render(form([{ ...newsletters, id: "r9" as MailRuleId }], { onSave }));
    expect(container.querySelector("li span")?.textContent).toBe(
      "Newsletters · Clean up · All accounts",
    );
  });

  it("edits a rule and limits it to chosen accounts", async () => {
    const receipts = { ...newsletters, id: "r2" as MailRuleId, name: "Receipts" };
    const onSave = vi.fn(async (_rules: ReadonlyArray<MailRule>) => null);
    render(form([newsletters, receipts], { onSave }));
    click(buttonIn(container, "Edit Newsletters"));
    expect(nameField().value).toBe("Newsletters");
    click(labelled(dialog()!, "Choose"));
    expect(buttonIn(dialog()!, "Save")?.disabled).toBe(true);
    click(labelled(dialog()!, "jane@example.com"));
    click(labelled(dialog()!, "Triage"));
    type(nameField(), "Personal newsletters");
    await submit("Save");
    expect(onSave).toHaveBeenCalledWith([
      { ...newsletters, name: "Personal newsletters", accountIds: [personal.id], level: "triage" },
      receipts,
    ]);
    expect(dialog()).toBeNull();
  });

  it("lets a rule run on new mail while automatic triage is on", async () => {
    const onSave = vi.fn(async (_rules: ReadonlyArray<MailRule>) => null);
    render(form([newsletters], { onSave }));
    click(buttonIn(container, "Edit Newsletters"));
    const toggle = newMailSwitch();
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.getAttribute("aria-disabled")).not.toBe("true");
    click(toggle);
    await submit("Save");
    expect(onSave).toHaveBeenCalledWith([{ ...newsletters, onNewMail: true }]);
    render(form([{ ...newsletters, onNewMail: true }], { onSave }));
    expect(container.querySelector("li span")?.textContent).toBe(
      "Newsletters · Clean up · All accounts · New mail",
    );
    expect(container.textContent).not.toContain("does not run on new mail");
  });

  it("keeps the switch but says why it waits while automatic triage is off", async () => {
    const onSave = vi.fn(async (_rules: ReadonlyArray<MailRule>) => null);
    const receipts = {
      ...newsletters,
      id: "r2" as MailRuleId,
      name: "Receipts",
      onNewMail: true,
    };
    const archive = { ...newsletters, id: "r3" as MailRuleId, name: "Archive" };
    render(form([{ ...newsletters, onNewMail: true }, archive], { autoTriage: false, onSave }));
    expect(container.textContent).toContain(
      "Newsletters does not run on new mail until automatic triage is on.",
    );
    render(
      form([{ ...newsletters, onNewMail: true }, receipts, archive], {
        autoTriage: false,
        onSave,
      }),
    );
    expect(container.textContent).toContain(
      "Newsletters and Receipts do not run on new mail until automatic triage is on.",
    );
    click(buttonIn(container, "Edit Newsletters"));
    const toggle = newMailSwitch();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
    expect(dialog()?.textContent).toContain(NEW_MAIL_NEEDS_TRIAGE);
    type(nameField(), "Weekly newsletters");
    await submit("Save");
    expect(onSave).toHaveBeenCalledWith([
      { ...newsletters, name: "Weekly newsletters", onNewMail: true },
      receipts,
      archive,
    ]);
  });

  it("deletes a rule after confirmation", async () => {
    const onSave = vi.fn(async (_rules: ReadonlyArray<MailRule>) => null);
    render(form([newsletters], { onSave }));
    click(buttonIn(container, "Delete Newsletters"));
    expect(dialog()?.textContent).toContain("Delete Newsletters?");
    expect(onSave).not.toHaveBeenCalled();
    await submit("Delete");
    expect(onSave).toHaveBeenCalledWith([]);
  });

  it("refuses a name another rule has, before asking the server", async () => {
    const onSave = vi.fn(async (_rules: ReadonlyArray<MailRule>) => null);
    render(form([newsletters], { onSave }));
    click(buttonIn(container, "Add rule"));
    type(nameField(), "newsletters");
    type(promptField(), "Archive them.");
    await submit("Add rule");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'Another rule is already called "newsletters"',
    );
    expect(onSave).not.toHaveBeenCalled();
  });

  it("keeps what the user typed when the server refuses the rule", async () => {
    render(form([], { onSave: async () => "Could not save the rules" }));
    click(buttonIn(container, "Add rule"));
    type(nameField(), "Receipts");
    type(promptField(), "Label receipts as FYI.");
    await submit("Add rule");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Could not save the rules");
    expect(nameField().value).toBe("Receipts");
    expect(promptField().value).toBe("Label receipts as FYI.");
  });
});

describe("Run dialog", () => {
  const personalOnly = { ...newsletters, accountIds: [personal.id] };

  it("offers only the folders of covered accounts and starts on the chosen ones", async () => {
    const onRun = vi.fn(async (_ruleId: MailRuleId, _scope: RuleFolderScope) => null);
    render(form([personalOnly], { onRun }));
    click(buttonIn(container, "Run Newsletters"));
    const offered = [...dialog()!.querySelectorAll("fieldset")].map((set) => set.textContent);
    expect(offered).toEqual(["jane@example.comInboxArchive"]);
    expect(document.querySelector<HTMLInputElement>("#rule-run-since")?.value).toBe("2026-11-16");
    expect(buttonIn(dialog()!, "Run")?.disabled).toBe(true);
    click(labelled(dialog()!, "Archive"));
    await submit("Run");
    expect(onRun).toHaveBeenCalledWith("r1", {
      mailboxIds: ["m2"],
      since: new Date(2026, 10, 16).toISOString() as IsoDateTime,
    });
    expect(dialog()).toBeNull();
  });

  it("says the folders are loading and shows why a run did not start", async () => {
    let finish: (failure: string | null) => void = () => {};
    const onRun = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          finish = resolve;
        }),
    );
    render(form([personalOnly], { onRun }));
    click(buttonIn(container, "Run Newsletters"));
    click(labelled(dialog()!, "Inbox"));
    await submit("Run");
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Loading folders…");
    expect(buttonIn(dialog()!, "Cancel")?.disabled).toBe(true);
    click(buttonIn(dialog()!, "Close"));
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(dialog()).not.toBeNull();
    await act(async () => finish("Could not load Inbox of jane@example.com: connection refused"));
    expect(document.querySelector('[role="status"]')).toBeNull();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not load Inbox of jane@example.com: connection refused",
    );
    expect(dialog()).not.toBeNull();
  });

  it("is disabled and says why without an agent", () => {
    render(form([newsletters], { agentAvailable: false }));
    const run = buttonIn(container, "Run Newsletters");
    expect(run?.disabled).toBe(true);
    expect(run?.title).toBe(RUN_NEEDS_AGENT);
    expect(container.textContent).toContain(RUN_NEEDS_AGENT);
  });
});

describe("Rule runs in the assistant", () => {
  const message = {
    _tag: "UserMessage" as const,
    id: "i1" as ThreadItemId,
    createdAt: "2026-12-16T09:30:00.000Z" as IsoDateTime,
    text: "Run on Personal · Archive from 16 November 2026",
  };

  it("shows a run with what it was started on", () => {
    render(
      <UserMessageView
        item={{
          ...message,
          run: {
            ruleId: "r1" as MailRuleId,
            scope: {
              mailboxIds: ["m2" as MailboxId],
              since: "2026-11-15T23:00:00.000Z" as IsoDateTime,
            },
          },
        }}
      />,
    );
    const card = container.querySelector('[aria-label="Rule run"]');
    expect(card?.textContent).toBe("Rule runRun on Personal · Archive from 16 November 2026");
  });

  it("shows a typed message as usual", () => {
    render(<UserMessageView item={{ ...message, text: "Which newsletters did you keep?" }} />);
    expect(container.querySelector('[aria-label="Rule run"]')).toBeNull();
    expect(container.textContent).toBe("Which newsletters did you keep?");
  });
});

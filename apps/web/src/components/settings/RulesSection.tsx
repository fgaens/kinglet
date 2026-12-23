import {
  ACCESS_LEVEL_LABELS,
  MAIL_RULE_LIMIT,
  MAIL_RULE_NAME_MAX,
  MAIL_RULE_PROMPT_MAX,
  RULE_LEVEL_HINTS,
  RULE_NEVER_SENDS,
  RULE_RUN_FOLDER_MAX,
  coveredAccounts,
  ruleAccountsLabel,
  ruleListProblem,
  type AccessLevel,
  type Account,
  type AccountId,
  type IsoDateTime,
  type Mailbox,
  type MailboxId,
  type MailRule,
  type MailRuleId,
  type RuleFolderScope,
} from "@kinglet/contracts";
import { usePendingEdit, usePendingEdits } from "./PendingEdits.tsx";
import { useState } from "react";
import { Button } from "../ui/Button.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Input } from "../ui/Field.tsx";
import { Switch } from "../ui/Switch.tsx";

const LEVELS: ReadonlyArray<AccessLevel> = ["read", "triage", "cleanup"];

export const RUN_NEEDS_AGENT = "Sign in to an agent to run rules.";

export const NEW_MAIL_NEEDS_TRIAGE = "Needs automatic triage, which you can turn on above.";

const newMailPaused = (rules: ReadonlyArray<MailRule>) => {
  const names = rules.map((rule) => rule.name);
  const list =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${list} ${names.length === 1 ? "does" : "do"} not run on new mail until automatic triage is on.`;
};

type RuleAccount = Pick<Account, "id" | "email" | "displayName">;
type RuleFolder = Pick<Mailbox, "id" | "accountId" | "name" | "role">;

const folderName = (folder: RuleFolder) => (folder.role === "inbox" ? "Inbox" : folder.name);

const dayInput = (date: Date) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");

export const defaultRunDay = (today: Date) =>
  dayInput(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30));

const startOfDay = (day: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : (date.toISOString() as IsoDateTime);
};

export function RuleEditor(props: {
  readonly onCancel?: () => void;
  readonly rule: MailRule;
  readonly isNew: boolean;
  readonly others: ReadonlyArray<MailRule>;
  readonly accounts: ReadonlyArray<RuleAccount>;
  readonly autoTriage: boolean;
  readonly onClose: () => void;
  readonly onSave: (rule: MailRule) => Promise<string | null>;
}) {
  const [name, setName] = useState(props.rule.name);
  const [prompt, setPrompt] = useState(props.rule.prompt);
  const [allAccounts, setAllAccounts] = useState(props.rule.accountIds.length === 0);
  const [chosen, setChosen] = useState<ReadonlySet<AccountId>>(new Set(props.rule.accountIds));
  const [level, setLevel] = useState<AccessLevel>(props.rule.level);
  const [onNewMail, setOnNewMail] = useState(props.rule.onNewMail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accountIds = allAccounts
    ? []
    : props.accounts.filter((account) => chosen.has(account.id)).map((account) => account.id);
  const ready =
    name.trim() !== "" && prompt.trim() !== "" && (allAccounts || accountIds.length > 0);

  const save = async (closeOnSuccess = true) => {
    if (!ready) return "Enter a name and instructions, then choose accounts.";
    const rule: MailRule = {
      id: props.rule.id,
      name: name.trim(),
      prompt: prompt.trim(),
      accountIds,
      level,
      onNewMail,
    };
    const problem = ruleListProblem([...props.others, rule]);
    if (problem !== null) {
      setError(problem);
      return problem;
    }
    setBusy(true);
    setError(null);
    const failure = await props.onSave(rule);
    setBusy(false);
    if (failure !== null) setError(failure);
    else if (closeOnSuccess) props.onClose();
    return failure;
  };

  const dirty =
    name !== props.rule.name ||
    prompt !== props.rule.prompt ||
    onNewMail !== props.rule.onNewMail ||
    level !== props.rule.level ||
    allAccounts !== (props.rule.accountIds.length === 0) ||
    accountIds.length !== props.rule.accountIds.length ||
    accountIds.some((id) => !props.rule.accountIds.includes(id));
  usePendingEdit("Mail rule", dirty, busy, () => save(false));

  const toggle = (id: AccountId, checked: boolean) => {
    const next = new Set(chosen);
    if (checked) next.add(id);
    else next.delete(id);
    setChosen(next);
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) void save();
      }}
    >
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Name</span>
        <Input
          id="rule-name"
          value={name}
          maxLength={MAIL_RULE_NAME_MAX}
          placeholder="Newsletters"
          disabled={busy}
          autoFocus
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <div className="flex flex-col gap-1 text-sm">
        <label htmlFor="rule-prompt" className="font-medium">
          What the rule does
        </label>
        <textarea
          id="rule-prompt"
          aria-describedby="rule-prompt-count"
          className="min-h-32 rounded-md border border-border bg-surface px-2.5 py-2 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
          rows={5}
          maxLength={MAIL_RULE_PROMPT_MAX}
          value={prompt}
          placeholder="Move newsletters I have not opened in two weeks to Trash. Keep receipts and anything from people I wrote to."
          disabled={busy}
          onChange={(event) => setPrompt(event.target.value)}
        />
        <span id="rule-prompt-count" className="self-end text-xs text-muted">
          {prompt.length} / {MAIL_RULE_PROMPT_MAX}
        </span>
      </div>
      <fieldset className="flex flex-col gap-2 text-sm">
        <legend className="mb-1 font-medium">Accounts</legend>
        <div role="radiogroup" aria-label="Accounts" className="flex gap-4">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="rule-accounts"
              className="accent-[var(--color-accent)]"
              checked={allAccounts}
              disabled={busy}
              onChange={() => setAllAccounts(true)}
            />
            All accounts
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="rule-accounts"
              className="accent-[var(--color-accent)]"
              checked={!allAccounts}
              disabled={busy}
              onChange={() => setAllAccounts(false)}
            />
            Choose
          </label>
        </div>
        {allAccounts ? null : (
          <ul className="flex flex-col gap-1 pl-1">
            {props.accounts.map((account) => (
              <li key={account.id}>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="accent-[var(--color-accent)]"
                    checked={chosen.has(account.id)}
                    disabled={busy}
                    onChange={(event) => toggle(account.id, event.target.checked)}
                  />
                  {account.email}
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <div className="flex flex-col gap-2 text-sm">
        <span id="rule-level" className="font-medium">
          Level
        </span>
        <div
          role="radiogroup"
          aria-labelledby="rule-level"
          className="divide-y divide-border rounded-lg border border-border bg-surface"
        >
          {LEVELS.map((option) => (
            <label key={option} className="flex cursor-pointer items-start gap-3 px-3 py-2.5">
              <input
                type="radio"
                name="rule-level"
                value={option}
                className="mt-1 accent-[var(--color-accent)]"
                checked={level === option}
                disabled={busy}
                onChange={() => setLevel(option)}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{ACCESS_LEVEL_LABELS[option]}</span>
                <span className="text-muted">{RULE_LEVEL_HINTS[option]}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="text-muted">{RULE_NEVER_SENDS}</p>
      </div>
      <div className="flex items-start gap-4 rounded-lg border border-border bg-surface px-3 py-2.5 text-sm">
        <div className="min-w-0 flex-1">
          <div id="rule-on-new-mail-label" className="font-medium">
            Run on new mail
          </div>
          <p id="rule-on-new-mail-description" className="text-muted">
            {props.autoTriage
              ? "Automatic triage picks the new Inbox mail this rule applies to, and the rule runs on just those messages."
              : NEW_MAIL_NEEDS_TRIAGE}
          </p>
        </div>
        <Switch
          id="rule-on-new-mail"
          checked={onNewMail}
          disabled={busy || !props.autoTriage}
          aria-labelledby="rule-on-new-mail-label"
          aria-describedby="rule-on-new-mail-description"
          onCheckedChange={setOnNewMail}
        />
      </div>
      {error === null ? null : (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={props.onCancel ?? props.onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!ready || busy}>
          {busy ? "Saving…" : props.isNew ? "Add rule" : "Save"}
        </Button>
      </div>
    </form>
  );
}

export function RunRuleForm(props: {
  readonly rule: MailRule;
  readonly accounts: ReadonlyArray<RuleAccount>;
  readonly mailboxes: ReadonlyArray<RuleFolder>;
  readonly today: Date;
  readonly onClose: () => void;
  readonly onRun: (scope: RuleFolderScope) => Promise<string | null>;
}) {
  const [selected, setSelected] = useState<ReadonlyArray<MailboxId>>([]);
  const [day, setDay] = useState(() => defaultRunDay(props.today));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accounts = coveredAccounts(props.rule, props.accounts);
  const since = startOfDay(day);
  const tooMany = selected.length > RULE_RUN_FOLDER_MAX;
  const ready = selected.length > 0 && !tooMany && since !== null;

  const run = async (scope: RuleFolderScope) => {
    setBusy(true);
    setError(null);
    const failure = await props.onRun(scope);
    setBusy(false);
    if (failure !== null) setError(failure);
  };

  const toggle = (id: MailboxId, checked: boolean) =>
    setSelected(checked ? [...selected, id] : selected.filter((entry) => entry !== id));

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) void run({ mailboxIds: selected, since });
      }}
    >
      {accounts.length === 0 ? (
        <p className="text-sm text-muted">
          This rule covers none of your accounts. Edit it to choose one.
        </p>
      ) : (
        accounts.map((account) => (
          <fieldset key={account.id} className="flex flex-col gap-1 text-sm">
            <legend className="mb-1 font-medium">{account.email}</legend>
            {props.mailboxes
              .filter((mailbox) => mailbox.accountId === account.id)
              .map((mailbox) => (
                <label key={mailbox.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="accent-[var(--color-accent)]"
                    checked={selected.includes(mailbox.id)}
                    disabled={busy}
                    onChange={(event) => toggle(mailbox.id, event.target.checked)}
                  />
                  {folderName(mailbox)}
                </label>
              ))}
          </fieldset>
        ))
      )}
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Mail from</span>
        <Input
          id="rule-run-since"
          type="date"
          value={day}
          disabled={busy}
          onChange={(event) => setDay(event.target.value)}
        />
      </label>
      <p className="text-sm text-muted">
        Kinglet first loads these folders back to that date, then the agent works through the mail
        in one conversation for this rule. {RULE_NEVER_SENDS}
      </p>
      {tooMany ? (
        <p className="text-sm text-warning">Choose at most {RULE_RUN_FOLDER_MAX} folders.</p>
      ) : null}
      {busy ? (
        <p role="status" className="text-sm">
          Loading folders…
        </p>
      ) : null}
      {error === null ? null : (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={props.onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!ready || busy}>
          {busy ? "Starting…" : "Run"}
        </Button>
      </div>
    </form>
  );
}

type Editing = { readonly rule: MailRule; readonly isNew: boolean };

export function RulesForm(props: {
  readonly rules: ReadonlyArray<MailRule> | null;
  readonly accounts: ReadonlyArray<RuleAccount>;
  readonly mailboxes: ReadonlyArray<RuleFolder>;
  readonly agentAvailable: boolean;
  readonly autoTriage: boolean;
  readonly today: Date;
  readonly newId: () => MailRuleId;
  readonly onSave: (rules: ReadonlyArray<MailRule>) => Promise<string | null>;
  readonly onRun: (ruleId: MailRuleId, scope: RuleFolderScope) => Promise<string | null>;
}) {
  const { wrap, requestClose } = usePendingEdits();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<MailRule | null>(null);
  const [running, setRunning] = useState<MailRule | null>(null);
  const [starting, setStarting] = useState(false);

  const { rules } = props;
  if (rules === null) return <p className="text-sm text-muted">Loading…</p>;
  const full = rules.length >= MAIL_RULE_LIMIT;
  const waiting = props.autoTriage ? [] : rules.filter((rule) => rule.onNewMail);

  const add = () =>
    setEditing({
      rule: {
        id: props.newId(),
        name: "",
        prompt: "",
        accountIds: [],
        level: "read",
        onNewMail: false,
      },
      isNew: true,
    });

  const saveRule = (rule: MailRule, isNew: boolean) =>
    props.onSave(
      isNew ? [...rules, rule] : rules.map((entry) => (entry.id === rule.id ? rule : entry)),
    );

  return (
    <div className="flex flex-col gap-3" aria-labelledby="assistant-rules" role="group">
      <h4 id="assistant-rules" className="text-sm font-semibold">
        Rules
      </h4>
      <p className="text-sm text-muted">
        Describe in your own words what to do with mail, then run the rule on the folders you
        choose, or let it run on new mail that automatic triage picks for it. Each rule has its own
        conversation and level, and only changes the mail of its run.
      </p>
      {rules.length === 0 ? (
        <p className="text-sm text-muted">No rules yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
          {rules.map((rule) => (
            <li key={rule.id} className="flex items-center gap-2 px-4 py-2.5">
              <span className="min-w-0 flex-1 truncate text-sm">
                <span className="font-medium">{rule.name}</span>
                <span className="text-muted">
                  {" · "}
                  {ACCESS_LEVEL_LABELS[rule.level]} · {ruleAccountsLabel(rule, props.accounts)}
                  {rule.onNewMail ? " · New mail" : null}
                </span>
              </span>
              <Button
                aria-label={`Run ${rule.name}`}
                title={props.agentAvailable ? undefined : RUN_NEEDS_AGENT}
                disabled={!props.agentAvailable}
                onClick={() => setRunning(rule)}
              >
                Run…
              </Button>
              <Button
                variant="ghost"
                aria-label={`Edit ${rule.name}`}
                onClick={() => setEditing({ rule, isNew: false })}
              >
                Edit
              </Button>
              <Button
                variant="ghost"
                aria-label={`Delete ${rule.name}`}
                onClick={() => setDeleting(rule)}
              >
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
      {props.agentAvailable || rules.length === 0 ? null : (
        <p className="text-sm text-muted">{RUN_NEEDS_AGENT}</p>
      )}
      {waiting.length === 0 ? null : (
        <p className="text-sm text-warning">{newMailPaused(waiting)}</p>
      )}
      <div className="flex items-center gap-3">
        <Button disabled={full} onClick={add}>
          Add rule
        </Button>
        {full ? (
          <span className="text-sm text-muted">Kinglet keeps at most {MAIL_RULE_LIMIT} rules.</span>
        ) : null}
      </div>
      {wrap(
        <Dialog
          open={editing !== null}
          onOpenChange={(open) => {
            if (!open) requestClose(() => setEditing(null));
          }}
          title={editing === null || editing.isNew ? "New rule" : `Edit ${editing.rule.name}`}
          width="max-w-xl"
        >
          {editing === null ? null : (
            <RuleEditor
              key={editing.rule.id}
              rule={editing.rule}
              isNew={editing.isNew}
              others={rules.filter((entry) => entry.id !== editing.rule.id)}
              accounts={props.accounts}
              autoTriage={props.autoTriage}
              onCancel={() => requestClose(() => setEditing(null))}
              onClose={() => setEditing(null)}
              onSave={(rule) => saveRule(rule, editing.isNew)}
            />
          )}
        </Dialog>,
      )}
      <Dialog
        open={running !== null}
        onOpenChange={(open) => {
          if (!open && !starting) setRunning(null);
        }}
        title={running === null ? "Run rule" : `Run ${running.name}`}
        description="Choose the folders and how far back the rule looks."
      >
        {running === null ? null : (
          <RunRuleForm
            key={running.id}
            rule={running}
            accounts={props.accounts}
            mailboxes={props.mailboxes}
            today={props.today}
            onClose={() => setRunning(null)}
            onRun={async (scope) => {
              setStarting(true);
              const failure = await props.onRun(running.id, scope);
              setStarting(false);
              if (failure === null) setRunning(null);
              return failure;
            }}
          />
        )}
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={deleting === null ? "Delete rule?" : `Delete ${deleting.name}?`}
        description="Its conversation stays in the assistant as an ordinary conversation."
        confirmLabel="Delete"
        onConfirm={() =>
          deleting === null
            ? Promise.resolve(null)
            : props.onSave(rules.filter((entry) => entry.id !== deleting.id))
        }
      />
    </div>
  );
}

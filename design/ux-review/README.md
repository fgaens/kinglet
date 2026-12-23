# Kinglet UX proposal

**Ship the reader fix and protect unsaved edits first.** Then give people one place to manage a sender and show when automation needs attention. Keep separate views when they answer different questions.

## Findings from the initial review

I rendered the web client from `0700fc9` in Chromium with sample messages and default pane widths. The sample replaced network data. No live mailbox, agent run, native Mac session or user study was involved.

**The message toolbar spills into adjacent content.** With read-aloud available, its 14 buttons take 496 px before the subject and padding. At 1440 px, opening Assistant shrinks the reader from 816 to 396 px. Reply later, Read aloud, Flag and Mark unread cross the divider. At 1280 px with Assistant open, seven controls cross it. At [390 px](mobile-reader.png), five extend past the screen. The same toolbar is used inside Feed cards.

[![The last four mail actions overlap the Assistant header in a 1440 px window](reader-with-assistant.png)](reader-with-assistant.png)

Size the [toolbar](../../apps/web/src/components/mail/Reader.tsx) to its container. Keep **Reply**, **Archive**, **Reply later**, **Ask** and **More** in stable positions where they fit. Keep Back on small screens. Move lower-priority actions into a keyboard-accessible More menu as space runs out. Include labels and existing shortcuts. On narrow screens show the subject once, above the message body. Keep Delete away from buttons that change position as panes open.

**Unsaved instructions disappear.** In Settings → Assistant I typed “Please reply in Dutch”, visited Appearance and returned. The field was empty. [Settings changes the mounted section](../../apps/web/src/components/settings/SettingsOverlay.tsx) while [the editor holds the draft locally](../../apps/web/src/components/settings/AssistantSection.tsx). Keep instruction and writing-style drafts in memory across section changes. Offer Save, Discard and Keep editing on close if needed. Keep explicit approval before applying learned writing style. Check signature and rule editors for the same risk.

## What to combine

### One sender, one set of controls

Rename **Destinations** to **Senders**. The [existing sender row](../../apps/web/src/components/settings/DestinationsSection.tsx) already supports screening, routing and alerts. Move the two global Screener switches into a clearly marked section above the directory. Keep Screener and Screened out in mail for daily review. Redirect old settings links to the equivalent section.

Put **Sender options ▾** beside From. Use the same controls there and in Settings. Let people change where the sender appears, how they’re screened when enabled and when to notify. Show the address and scope before a routing change. “Applies to past and future mail across all accounts. Your mail folders stay as they are.” Explain the optional Screened Out server move separately.

Keep **Notifications** as the place to investigate missing alerts. Show the device switch, default policy, assistant alerts, watched conversations and a filtered view of both Always and Never exceptions. Reuse the same sender preference and replace “Remove” with “Use default”. Label the sidebar bell “Desktop notifications on this device”.

The [Feed](../../apps/web/src/components/mail/FeedView.tsx) and [Paper Trail](../../apps/web/src/components/mail/PaperTrailView.tsx) say “They never notify you.” Replace that with **“Quiet by default. You can turn on alerts for a sender or conversation.”** Show the effective reason beside the control when settings interact.

| If someone chooses…                      | Explain what happens                                             |
| ---------------------------------------- | ---------------------------------------------------------------- |
| The Feed and Always                      | “New mail from this sender can still notify you.”                |
| Never and Watch replies                  | “You’ll still hear about replies in this conversation.”          |
| Watch replies and Mute                   | “Muted. New replies are marked read and archived.” Offer Unmute. |
| Always while screening holds the sender  | “Alerts start when you allow this sender.”                       |
| Any alert with desktop notifications off | “Desktop alerts are off on this device.” Link to Notifications.  |

Use the [actual notification policy](../../packages/contracts/src/newMailPolicy.ts) for these explanations. Mute changes mail handling. Keep it separate from Watch and label it **Mute and archive replies**.

### One place for automatic work

Create **Settings → Automation** beside Assistant. Move automatic triage, automatic drafts and rules together. Keep standing instructions and writing style under Assistant. Keep signatures per account and external agent tokens under Connections. The original proposal kept the eight sections in the reviewed version. The reconciled version also keeps Environments under Connections.

Show what depends on automatic triage. Turning it off pauses automatic drafts and new-mail rules. Manual rule runs remain available with an agent. When a rule handles a message, the automatic draft is skipped. Keep Smart notifications independent and link to their setting, since they [can request triage separately](../../apps/server/src/notifications/MailDelivery.ts).

When configured work is blocked, show a compact link in Inbox and Reply later, such as **“Drafts paused · Sign in to an agent”** or **“Automation paused · Usage limit”**. Link to the cause and next action. Reuse known [pause reasons](../../apps/web/src/hooks/useAutomationState.ts). Distinguish an unavailable agent from a failed run. Avoid promising a job succeeded without a server result.

### Group the sidebar by intent

| Group     | Entries                                 | Why keep them distinct                                                                                                                                                        |
| --------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mail      | Priority inbox, The Feed, Paper Trail   | Test “Priority inbox” against “Kinglet inbox”. The top Inbox is filtered by sender across accounts. Each account Inbox includes other destinations too, subject to screening. |
| Follow-up | Reply later, Snoozed, Waiting for reply | I owe a reply, I chose a return time, or someone owes me a reply. Show “2 due” for Waiting. A snoozed reply can return to Reply later.                                        |
| Screening | Screener, Screened out                  | Review new senders or reverse a prior decision. Show only when enabled.                                                                                                       |
| Accounts  | Provider folders under each address     | Preserve familiar folder names and account-specific actions.                                                                                                                  |

Keep **Needs reply** as an assistant suggestion and **Reply later** as the working queue. Keep **Focus & Reply** as an action on that queue. Replace “3 waiting in Reply later” with “3 replies to write” so Waiting has one meaning. Make New message reachable from search, Feed and Waiting without requiring the keyboard shortcut.

## Delivery and validation

1. **Prevent broken layouts and lost edits.** Check 288, 390, 396 and 816 px reader widths, keyboard-only navigation, Feed cards and 200% zoom. Every command must be reachable and menus must stay visible. Test switching sections, Escape, Back and failed saves with unsaved edits. Correct the two misleading alert descriptions in this release.
2. **Expose automation status.** Test triage off, sign-in required, usage pause and a rule-handled message. Ask testers to explain a missing draft and find the relevant control from Inbox.
3. **Consolidate sender controls.** Ask testers to route a newsletter to The Feed, keep its alerts, then silence it except for one watched thread. Verify both entry points stay in sync and other accounts reflect the choice.
4. **Test sidebar labels before renaming.** Ask testers to find a receipt in its account Inbox, defer their own reply and chase an unanswered message. Record first clicks, wrong turns and unaided completion. Treat four out of five unaided completions per task as a proposed pilot target.

## Design review

Claude Opus 5.5 initially prioritized automation visibility and proposed replacing the notification exception list with a link. After reviewing the measured overflow and the missing-alert scenario, we agreed the toolbar comes first and both exception types should remain visible. Claude suggested swapping Ask for Delete when Assistant opens. I recommend stable action positions to reduce accidental deletion.

This proposal changes presentation and navigation only. It preserves rule execution, notification precedence, mail routing, shortcuts and permissions.

## Verification on 23 December 2026

After integrating the 38 commits through `8c64d0b`, all 1,730 tests in 137 files passed with mail integration enabled. The final web changes passed all 682 web tests, type checking, lint, formatting and the desktop build. Vite reported a 867 kB minified entry chunk against its 800 kB warning threshold.

I ran the macOS app with an isolated profile and two local GreenMail IMAP accounts containing synthetic messages. The reader uses More for overflow on desktop and keeps the existing bottom bar and action sheet on phones. Automation uses the host’s reported pause reason when available. Linked devices keep host-managed settings read-only.

| Workflow                                                                                            | Result in the desktop app                                                                                                   |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Edit instructions and writing style, switch to Appearance, press Escape and save                    | Both edits survived a reload.                                                                                               |
| Route a newsletter to The Feed, change Always to Never, watch one conversation and reset the sender | Both accounts reflected the route. Sender options and Notifications showed the same preferences and watch.                  |
| Route receipts to Paper Trail                                                                       | The bundle included both accounts. Sam’s account Inbox still showed both the receipt and newsletter.                        |
| Defer a reply, snooze it, undo the snooze and switch through Waiting for reply                      | The message returned to Reply later.                                                                                        |
| Open and close Assistant                                                                            | All toolbar buttons fit within 288, 396 and 816 px reader panes.                                                            |
| Resize to 390 px and use the compact reader                                                         | All five bottom actions fit. More exposed Watch and Mute. Sender options opened from the message.                           |
| Follow the compact Automation link, switch to Notifications, then close Settings                    | The link opened the correct section and Close returned to mail. Back preserved an unsaved edit after choosing Keep editing. |
| Open More at 200% zoom                                                                              | The menu stayed inside the 640 × 395 viewport. Escape closed the menu.                                                      |
| Enable drafts with no agent signed in, then disable automatic triage                                | Reply later and Inbox explained the respective pauses. Both links opened Automation.                                        |

Compact checks used a resized desktop window. Physical phone testing is still pending. External provider delivery, system notification delivery, live agent runs and user comprehension remain unverified.

## Pilot worksheet

The combined Inbox keeps its name and shows “Across accounts” in the header pending a user pilot. Use two test accounts with a receipt in each, a newsletter, an unanswered invitation, a sent message due for follow-up and automatic drafts paused. Reset the test data between participants.

| Prompt                                                                                                              | What to observe                                                                 |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| “Find the travel receipt in Sam’s account. Where would you look for all of Sam’s other incoming mail?”              | Can they distinguish the account Inbox from the combined Inbox and Paper Trail? |
| “Keep the newsletter out of your main Inbox, but keep its alerts. Now silence all but this one conversation.”       | Can they find the sender controls and explain which replies will notify them?   |
| “You owe Lee a reply. Set it aside to answer tomorrow. Now find the message where you’re waiting for someone else.” | Can they distinguish a snoozed task from a follow-up that is due?               |
| “You expected a draft for this message. Find out why it is missing and what you could do next.”                     | Can they identify the pause reason and reach the relevant control?              |

Record each participant’s first click, wrong turns, requests for help and unaided completion for each task. If the combined Inbox causes confusion, compare “Priority inbox” and “Kinglet inbox” using the same tasks before changing the label.

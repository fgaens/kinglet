## Why

Work mail is full of issue and pull-request references: GitHub notifications, Jira updates,
Linear mentions. They hide in long bodies or in HTML links. Showing them as links at the top of
the message lets the user jump straight to the work item.

## What Changes

- The reader shows a "Linked work" row with one chip per referenced work item, opening it in a
  new tab.
- Recognised: GitHub issues and pull requests, GitLab issues and merge requests, Jira issues
  (`/browse/KEY-123` links) and Linear issues. Bare Jira keys like `FOR-212` in the subject or
  text link too when the same message holds a Jira link to that site.
- Duplicates collapse; at most eight chips show.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mail-reading`: linked work items in the reader.

## Impact

- Contracts: `workItemLinks` with tests.
- Web: chip row in the reader. No server change.

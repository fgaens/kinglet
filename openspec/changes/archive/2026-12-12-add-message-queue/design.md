## Decisions

### Queue lives on the thread

`threads.queue_json` holds `[{ id, text, createdAt }]` in order, so the queue survives a reload
and a server restart. `AssistantThread.queued` exposes it.

### The turn fiber drains the queue

Each conversation runs its turns in one fiber in the `running` FiberMap. After a turn succeeds,
the same fiber pops the first queued message, records it as a user message and starts the next
turn with a fresh copy of the thread (so it resumes the provider session the previous turn
created). Starting a new fiber from inside the running one would interrupt it, so draining stays
in the loop.

| Turn outcome | Queue |
|---|---|
| completed | next message is sent |
| stopped by the user | paused |
| failed | paused (the retry bar stays) |

### Paused queue

While the conversation is idle or failed, each queued message has Send (removes it and starts a
turn with it) and Remove. A message typed in the composer while idle is sent at once; after that
turn completes, the queue drains.

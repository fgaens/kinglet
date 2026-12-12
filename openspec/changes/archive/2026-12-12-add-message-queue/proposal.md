## Why

While the assistant is answering, the composer only offers Stop. A follow-up thought has to wait
until the turn ends, or the user stops the turn and loses its progress.

## What Changes

- Sending while the conversation is busy queues the message instead of failing.
- After a turn completes, the next queued message is sent automatically, one at a time.
- Stopping a turn or a failed turn pauses the queue; queued messages stay and can be sent or
  removed one by one.
- The assistant panel shows queued messages above the composer with Remove, and Send while the
  queue is paused; the thread list shows the queue length.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `assistant-threads`: queued follow-up messages.

## Impact

- Migration `0009_thread_queue` adds `threads.queue_json`.
- Contracts: `QueuedMessage`, `AssistantThread.queued`, RPCs `threads.unqueue` and
  `threads.sendQueued`.
- Server: `AgentThreads.send` queues while busy; the turn fiber drains the queue.
- Web: queued list and queue button in the composer.

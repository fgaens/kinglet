## 1. Contracts and storage

- [x] 1.1 `QueuedMessage`, `AssistantThread.queued`, RPCs `threads.unqueue`, `threads.sendQueued`
- [x] 1.2 Migration `0009_thread_queue`, store methods

## 2. Server

- [x] 2.1 `send` queues while busy; turn fiber drains after success; stop and failure pause
- [x] 2.2 Tests: queue, drain order, stop pauses, remove, send queued

## 3. Web

- [x] 3.1 Queued list with Remove and Send; composer queues while busy; queue count in list

## 4. Verification

- [x] 4.1 typecheck, lint, tests; real Claude conversation drains a queued follow-up

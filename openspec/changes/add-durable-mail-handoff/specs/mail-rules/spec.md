## MODIFIED Requirements

### Requirement: A run that was cut off starts again
When the server starts, a run that was going on when it stopped SHALL start again on those of its
messages that still exist outside Trash, followed by the runs that were waiting. This SHALL include a
run whose agent stopped because of the signal that closes Kinglet. A run the user stopped SHALL NOT
start again, and neither SHALL a run on new mail whose outcome was already recorded. A run on new
mail that starts again SHALL keep its job id.

#### Scenario: Kinglet was closed
- **WHEN** the user quits Kinglet after a run moved 3 of its 5 messages to Trash, and opens it again
- **THEN** the run starts again on the other 2

#### Scenario: Stopped by the user
- **WHEN** the user stopped a run and then restarts Kinglet
- **THEN** that run does not start again

#### Scenario: Closed from the terminal
- **WHEN** the user presses Ctrl+C in `pnpm dev` during a run and the agent exits before the server
- **THEN** the run starts again at the next start

#### Scenario: Finished just before the stop
- **WHEN** a run on new mail completed and the server stopped before the thread was marked idle
- **THEN** the run does not start again

## ADDED Requirements

### Requirement: Outcome of a run on new mail
Each automatic run on new mail SHALL carry the id of its job from the queue to the run, also when
the user sends it right away. It SHALL record its outcome before its conversation's status
changes: `succeeded` when its turn completes, `failed` on an error, `cancelled` when the user stops
it or removes it from the queue, and `skipped` when it does not start. A run cut off by the server
stopping SHALL record nothing until it ends. The queue SHALL NOT hold two entries with the same job
id.

#### Scenario: Succeeded
- **WHEN** "Newsletters" archives a new newsletter and its turn completes
- **THEN** the run's message in the conversation records `succeeded`

#### Scenario: Removed from the queue
- **WHEN** the user removes a waiting run on new mail from the queue
- **THEN** the conversation shows that it was removed and records `cancelled`

#### Scenario: Rule deleted while waiting
- **WHEN** the user deletes the rule while one of its runs on new mail waits
- **THEN** the run does not start and records `skipped`

#### Scenario: Queued twice
- **WHEN** interrupted-run recovery re-queues a run whose entry is already in the queue
- **THEN** the queue holds one entry for it

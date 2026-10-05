# Saved friend challenges

Friends can play the same quiz at different times. **Play anytime** is the default
in the friend challenge dialog; **Play live** keeps the existing simultaneous game.
An internet connection is required during each attempt.

## Player journey

1. Choose a friend and topic. Offline friends remain eligible for an anytime challenge.
2. Play the first attempt. Until it finishes, the draft is private to its creator.
3. Finishing publishes the challenge and saves the creator's result. The recipient
   has 72 hours to start. A started attempt has its own bounded completion deadline.
4. Both players receive identical frozen question text, passages, images, answer
   order, timing, and scoring rules. Question-bank edits cannot change this pack.
5. After both finish, the saved comparison shows scores, accuracy, and both answers
   to each question. A new challenge selects a fresh pack through the normal selector.

People has a Challenges entry. Home surfaces challenges requiring action. Activity
and Telegram links open the exact saved challenge, including after authentication.
The hub separates Your turn, Waiting, and Completed. Open challenges are returned
separately from paginated history so older invitations cannot disappear behind
newer completed games. The interface supports English and Uzbek.

Closing a challenge detail does not decline it. Leaving a started attempt does not
pause its clock; returning resumes the persisted attempt. A retry cannot reset a
deadline, submit another choice, or create another attempt. Question timeouts score
zero. Essential images have a bounded loading phase before the question opens.

## Lifecycle and limits

```mermaid
stateDiagram-v2
  [*] --> Draft: choose friend and topic
  Draft --> Pending: creator completes
  Pending --> Completed: recipient completes
  Draft --> Expired: draft or attempt deadline
  Pending --> Expired: start or attempt deadline
  Pending --> Declined: recipient declines before starting
  Draft --> Cancelled: creator cancels
  Pending --> Cancelled: creator cancels before recipient starts
  Draft --> Cancelled: relationship unavailable
  Pending --> Cancelled: relationship unavailable
```

- Unstarted drafts expire after ten minutes. Published invitations allow 72 hours
  to start, with one reminder during the final 24 hours.
- One open challenge per unordered friend pair, up to five outgoing and ten
  incoming open challenges, and thirty creations per creator per day.
- A pending invitation does not occupy gameplay admission. An actual attempt
  shares the server's exclusive admission slot with live games and matchmaking.
- Expiration, cancellation, and declining do not produce a competitive win/loss
  or MMR change. Completed own attempts retain their eligible learning rewards.
- Blocking, unfriending, and account removal cancel active challenges and suppress
  future contact. Completed comparison records remain historical records.

## Persistence and correctness

`saved_challenges` stores the relationship, lifecycle, frozen identities, pacing,
and selection context. `saved_challenge_questions` stores full ordered snapshots;
its image reference prevents asset cleanup from invalidating a playable review.
`saved_challenge_attempts` stores each player's clock, answers, score, and frozen
progression eligibility. SQL functions commit each transition atomically.

The public RPC is `saved_challenges`; its versioned contract is in
[saved-challenges-contract.json](plans/saved-challenges-contract.json). Public
responses explicitly project only permitted information. Choices are withheld
during reading; future questions and opponent answers are withheld. Own reviews
include only questions actually shown. Full comparison requires both attempts.

Creation request IDs, per-question acceptance, unique attempts, and durable event
receipts make retries safe. Native storage CAS and a database admission trigger
prevent a delayed live-game request from replacing a committed saved attempt.
The database is authoritative across client and server restarts.

State transitions also commit durable events. `_cron_saved_challenges` independently
runs every five seconds through `docker/notification-cron.sh`, recovering history,
learning progression, exposure records, reminders, and notification delivery.
It requires service authentication. Push delivery respects preferences and quiet
hours; notifications link to `/challenges/<id>` and Telegram uses `sc_<id>`.
Telegram has no delivery idempotency key: ambiguous sends are recorded as uncertain
and not automatically resent. The app's durable inbox remains available.

## Verification and deployment

The ordinary server/client suites include DTO privacy, owner races, store recovery,
account switching, and request replay checks. SQL and pinned Nakama tests also
cover concurrent writes, deadlines, rewards, reminders, and restarts with bank edits.

```sh
npm run check
npm run build
npm run test:server
node --test client/tests/*.test.cjs
npm --prefix admin test
```

Opt-in integration tests require an explicitly configured disposable local database
with the application migrations applied. Never point fixture tests at production.
Set `SAVED_CHALLENGE_TEST_DATABASE_URL` and
`SAVED_CHALLENGE_SQL_TEST_DATABASE_URL` for SQL coverage;
`LIVE_SAVED_CHALLENGE_TESTS=1` and `LIVE_NAKAMA_BINARY` enable the real-server journey.
CI runs this against PostgreSQL 15 and Nakama 3.21.1.

Deploy the migrations before the runtime and client, and include the updated
notification worker script. Preserve the prior frontend assets for already-open
clients. A frontend rollback may retain the new compatible backend and schema;
once saved challenges exist, restoring an older backend would remove their RPCs
and worker recovery. Database restore is a separate recovery operation.

# Question selection implementation

Scope: improve question selection, exposure history, content identity, bank readiness,
publication and diagnostics. Preserve gameplay, rating rules and existing content.
Work locally; no production deployment or question deletion in this task.

Stages:
1. Versioned selection policy, regression tests and bounded two-player history.
2. Fresh-first difficulty selection, content/family uniqueness and full-bank catalogue.
3. Durable history independent of rating settlement, pending-match reservations and recovery.
4. Additive content migration, consistent authoring safeguards, staged bank activation.
5. Admin readiness/policy/diagnostics and meaningful analytics.
6. Build, regression/integration tests, simulations, performance comparison and rollout notes.

Acceptance: identical opponent layouts; no duplicate playable content across regulation
and overtime; no recent reuse when sufficient fresh alternatives exist; symmetric
oldest-exposure fallback; explicit shortage/degraded-history diagnostics; no exposure
credit for unused reserves; revision-safe caching/publication; bounded work at match
admission/completion; rollback affects new matches only.

Progress and measured verification are recorded in VERIFICATION.md when complete.

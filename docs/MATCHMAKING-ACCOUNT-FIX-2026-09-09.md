# Same-profile matchmaking fix — September 9, 2026

The user reported that two devices signed into the same profile could find each other in matchmaking. Reproduced locally with two separate logins: both received a matchmaker event containing the same account ID, two different socket session IDs, no authoritative match ID and a fallback match token.

The existing `onMatchmakerMatched` duplicate-user check runs after Nakama pairs and removes the tickets. Returning an empty string prevents creation of the quiz but still produces a relayed match token. The client accepts that event as a found match. This behavior is also visible in the [Nakama 3.21.1 matchmaker source](https://github.com/heroiclabs/nakama/blob/v3.21.1/server/matchmaker.go).

## Change

`server/src/main/matchmaker.ts` now supplies a `beforeMatchmakerAdd` hook. It stamps the authenticated account ID onto every queue ticket and appends an exclusion for that account before Nakama selects opponents. Existing category, subcategory, rating and region filters remain part of the request. Client-provided identity values are overwritten, including numeric-property collisions that would otherwise overwrite the string identity during Nakama's merge.

The UUID exclusion uses an unquoted keyword term. A live check caught that quoted UUIDs invoke phrase analysis and fail to exclude the indexed UUID. Preserve this distinction when changing the query.

`server/src/main.ts` exposes and registers the hook for `MatchmakerAdd`. The existing duplicate-user check remains in place. No database migration or client change is required.

## Verification

- Regression tests were written and observed failing before implementation. Six tests cover account identity across devices, preservation of existing filters, forged string/numeric identities, omitted optional fields, authentication and malformed requests.
- Server build passed. Full server suite: **293 passed, 27 opt-in skipped, 0 failed**.
- Real local browser sessions verified that two separate logins to one account do not match under strict filters, expanded/all-subcategory filters, or wildcard requests with forged identity properties.
- A third session signed into a different account matched exactly one of those devices with an authoritative quiz ID and two distinct players. Both players reached the first question; the other device remained searching.

Ignored local evidence: `logs/same-profile-repro.log`, `logs/same-profile-qa.cjs`, `logs/same-profile-qa.log`, `logs/same-profile-server-tests.log`. The browser check uses fresh logins and polls actual game state; async predicates in this installed Playwright version's `waitForFunction` do not wait for the predicate to become true.

The local Nakama service was restarted to load the build. **VPS deployment remains deferred.** This fix prevents self-pairing; it does not impose a new single-device login policy.

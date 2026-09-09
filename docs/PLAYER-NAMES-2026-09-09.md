# Player names — September 9, 2026

The user reported long names taking too much match space, broken Telegram names and accounts without a usable name, then authorized the fix.

## Result

- Matches use the same public identity as profiles and rankings, including a player's saved name and avatar. Joining or reconnecting no longer replaces that identity with Nakama's internal login username.
- Resolution prefers a saved profile name, then account display name, then Telegram name/handle. Generated login names ending in a numeric account ID stay internal. An account without a readable public name receives a stable short alias such as `Player A1B2C`.
- Public names and new profile saves have repeated whitespace and disruptive formatting controls cleaned. Uzbek letters/apostrophes, Cyrillic, combining accents and joined emoji remain intact. Empty/invisible names and replacement-character-corrupted candidates do not become public names.
- Live scoreboard names stay on one line with an ellipsis and consistent readable type. Full names remain available on profiles and in the scoreboard's text/title.
- Edit profile includes a compact match-name preview and English/Uzbek guidance recommending 3–20 characters. The existing accepted length remains 2–50; the suggestion does not force existing players to rename. Neutral fallback names get a clearer “Choose your game name” edit action.
- Avatar initials use complete grapheme clusters. Emoji use native fonts with the existing bundled emoji font as a fallback, including environments without system emoji fonts. Compact preview and live portrait initials fit their circles.
- Name validation errors have readable contrast, an alert and a description associated with the input. Generated numeric login handles are hidden in profile/follow captions when a different public name is available.

## Implementation

`server/src/main/utils.ts` owns normalization and public-name resolution. `match-handlers.ts` reuses the existing batched public-identity resolver for joins, spectators and reconnects; a failed identity lookup preserves a cached name or uses a neutral alias without preventing a join. `profile.ts` cleans a submitted name before existing validation and persistence. Internal authentication usernames and account IDs are unchanged; no schema migration or bulk rename is required.

`client/src/lib/player-name.ts` supplies grapheme-safe initials and profile-handle visibility. Match/profile/follow components use these helpers. The profile editor and live styles constrain compact name presentation. The shared font stack reuses the emoji font already shipped for chat; font faces load from the base stylesheet and individual Unicode subsets are requested as needed.

## Verification and local activation

- Server build/full suite: **298 passed, 27 opt-in tests skipped, zero failures**. New regression coverage exercises name priority, Telegram-only Unicode, cleanup/rejection, stable aliases, unchanged login identities, join broadcasts, reconnects and lookup-failure recovery.
- Client production build and targeted lint passed.
- **15 browser regressions passed** across live arena, mobile layout, motion and audio. Name coverage checks joined emoji/combining-letter initials, the actual emoji font used for glyph rendering and initials fitting 320/390px portraits.
- Real profile editor: English and Uzbek at 320/390/768px, long Unicode preview, ellipsis, no horizontal overflow and no axe violations for the tested WCAG tags. The invalid-name state also passed axe after correcting its error-message contrast.
- Actual local profile save rejected an invisible name, cleaned repeated spaces, preserved Unicode through reload and kept the login username unchanged.
- Actual local two-account matchmaking displayed both saved Unicode names. A real socket disconnect and automatic reconnect restored the same match and preserved the names on both clients. Test profile names/avatars were restored afterward.
- Local Nakama was restarted with the rebuilt runtime after confirming zero active matches. Its health check passed. VPS deployment remains deferred.

Telegram identity sources are covered by server tests; this pass did not perform a fresh Telegram-provider login. No production data was modified. Accessibility results apply to the inspected states, not an app-wide certification.

Ignored evidence: `logs/player-name-server-tests.log`, `logs/player-name-browser-tests.log`, `logs/player-name-client-build.log`, `logs/player-name-client-lint.log`, `logs/player-name-real-qa.log`, `logs/player-name-editor-*.png` and `logs/player-name-arena-final-320.png`.

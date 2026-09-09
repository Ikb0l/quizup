# Mobile, gameplay and chat polish — September 9, 2026

The reported friend-challenge, block-dialog, startup, gameplay, review and chat-presentation issues are fixed locally at [localhost:5200](http://localhost:5200). This pass follows the [complete chat delivery](COMPLETE-CHAT-DELIVERY-2026-09-08.md). The original gameplay sound assets are restored following the user's final correction.

## Behavior and causes

- Friend challenges and Block confirmation now open above Friends and the navigation. Their shared dialog renders in a body portal with its own theme; the animated player card previously trapped the fixed dialog and covered Send. Topic selection, submission, cancellation, keyboard focus and nested dialogs remain usable on short phones.
- Startup uses a visible light branded fallback. Normal web entry no longer waits for the external Telegram SDK or Google fonts. A Telegram launch loads its SDK through the authentication bootstrap, with visible loading, timeout/error recovery and Retry. Incomplete game state displays a loading surface with Leave instead of an empty render. Viewport measurements update on return, visibility changes and Telegram viewport events, while avoiding pinch-zoom layout shrinkage.
- Live games group the question and moderate answer buttons closely, with compact scores/timer above. Portrait phones keep all four answers visible; short landscape uses two columns. Question/reveal phases preserve button positions. Long passages scroll inside their own region. Answer letters and the extra status/indicator below answers are removed. Nunito questions and Outfit answers replace the previous oversized typography. Selected/correct/wrong feedback and real score effects remain within the configured pacing.
- Review answers use the full available text column, wrap naturally and omit live score bars. The modal's footer stays reachable on small screens.
- The emoji/sticker picker has two simple tabs, search and category/pack icons, with no filter dropdowns. It remembers the account's last tab and sticker pack. A tap sends a sticker directly and preserves the text draft; a hold or context-menu gesture opens preview/favorites. Opening the picker does not focus search or summon the keyboard. Search results remain tappable in a simulated 240-pixel visual viewport, with one rounded focus highlight.
- Sent and pending stickers share the same bounded dimensions and appear immediately at their final size. The growth animation is removed. Emoji-only messages remain readable at larger type sizes. Compact reaction pills show emoji and participant portraits; optimistic changes, adding the first reaction and removing the final reaction preserve message/sticker dimensions and adjacent positions.
- Original `/sounds/*.mp3` mappings are retained. The rejected generated replacement clips were removed. Preloading and current mute/volume checks remain; duplicate reveal events cannot replay the answer-result cue, and hidden tabs do not play effects.

General app typography remains Plus Jakarta Sans; chat and review use Nunito. The existing main navigation and other chat header/bubble choices remain consistent with the previously accepted design.

## Verification

| Check | Result |
|---|---|
| Full client state/unit suite | 90 passed, zero failures/skips |
| Full client browser regressions | 24 passed, zero failures/skips |
| Full client lint and TypeScript/Vite production build | Passed |
| Actual EN/UZ navigation | 110 route/viewport checks plus reload; zero page exceptions |
| Actual two-account friend challenge | Friends → topic → Send → other account Accept → same live game; passed |
| Final visual inspection | Chat and pickers at 320/390 pixels, review at 320 pixels and actual 320-pixel live game |
| Client whitespace check | Passed |

The navigation check covers Home, People, Topics, Rankings, Tournaments, Profile, Activity, Settings, Messages, Reports and Season in both languages at 320×568, 390×844, 667×375, 768×1024 and 1440×900. Gameplay regressions additionally cover 360×640 and 568×320, question/reveal stability, missing-round states and review wrapping. The sound browser check observes actual Web Audio playback after an answer tap, the original requested asset paths and mute on the following answer.

The real challenge check restored the owned QA accounts' original friendship, counters, gameplay statistics and history, and removed its test challenge/match records. No server changes, migrations, VPS deployment or XP work were needed for this pass.

Ignored evidence: `logs/mobile-client-unit-final.log`, `mobile-client-lint-final.log`, `mobile-client-build-final.log`, `mobile-browser-final.log`, `mobile-navigation-qa.log`, `mobile-challenge-live.log` and the `mobile-*-final-*.png` images. Earlier failed reproductions are retained separately from the final successful runs.

These checks used Chromium with touch/viewport emulation. Physical iOS/Android keyboard behavior and native Telegram insets remain outside the hardware coverage of this local verification.

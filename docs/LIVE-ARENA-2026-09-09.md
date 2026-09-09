# Live arena delivery and next ideas — September 9, 2026

The user requested a polished, energetic live question screen with larger portraits, score bars and question text, stronger answer feedback and realistic fire around the leading player. The latest supplied QuizUp game-panel reference governs the black/charcoal background, matching white portrait borders, black bar tracks and cyan timer. Their final clarification makes **bar fills and score colors follow the lead: green for the leader, red for the trailing player, neutral white on a tie**. Colors swap when the lead changes. The previously approved versus introduction remains red/blue. The horizontal question counter is removed.

## Delivered locally

- Black-to-charcoal arena, larger white question text, white answer surfaces and a cyan circular timer.
- Responsive portraits from 48–64px in portrait orientation, a 54px timer, 20px score tracks, and 22–30px question text. The user's final sizing correction reduced the oversized portraits and scales the fire with them. Short landscape layouts use 46px portraits and 10px tracks. Small-phone score typography adapts to the number of digits.
- Both portraits retain white borders. The leader's score, fill and point awards are green `#00d47b`; the trailing player's are red `#ff575f`. A tie uses neutral white, and both empty tracks remain black. Each fill represents that player's real score.
- The actual leader receives a textured orange fire halo, subtle animated heat distortion, three rising embers and a small crown. The generated transparent texture replaces the rejected CSS flame blobs. Fire switches when the lead changes, clears on a tie, and stays absent in solo practice.
- Bright green correct-answer cards and vivid red wrong-answer cards, with dark readable text, colored borders/glow, correct-answer sparks, a short wrong-answer text nudge, point trails and arrival halos. An incorrect choice from either player is shown in red, with a cross and accessible wrong-answer text. Answer buttons stay in place through submission and reveal.
- Removed the horizontal question counter from question and reveal screens. The existing timer remains available under its setting.
- Long answers expand inside a keyboard-scrollable answer group; text is no longer trapped in individual non-focusable scroll regions. Long questions/passages retain their own scroll region. Ordinary portrait questions retain four visible choices; short landscape and unusually long content can scroll within the arena.
- New effects honor app/OS reduced motion and document visibility. Decorative trails cancel when the viewport or nested answer list moves. Exact server scores remain visible. Existing sounds and configured match pacing remain unchanged.
- Corrected score-trail coordinates for an arena centered on desktop. The regression test measures the actual rendered start and arrival positions.

Files: `client/src/styles/match-live.css`, `client/src/components/game/MatchUI.tsx`, `client/src/components/game/LeaderFire.tsx`, `client/src/components/game/MatchEffects.tsx`, `client/src/screens/game/GameScreens.tsx`, and the EN/UZ leading-player label.

Fire texture: [delivered WebP](../client/public/art/effects/leader-fire.webp), 384×384 RGBA, 44,558 bytes. [Generated source PNG](assets/leader-fire-source.png) is preserved in the workspace. The built-in image-generation tool created it using this [full generation prompt](assets/leader-fire-prompt.txt); FFmpeg produced the smaller web delivery image while preserving alpha. The transparent center leaves the actual portrait clear. Only the texture receives heat distortion; OS/app reduced motion and hidden tabs remove the SVG animation.

## Verification

- 14 browser tests covering lead/tie/practice behavior and color swaps, hidden tabs and reduced motion, either player's incorrect selection, rendered score-trail coordinates, original audio/mute, steady mobile answer targets, review/results and existing motion behavior.
- EN/UZ layout and axe checks at 320×568, 390×844, 500×780, 768×1024, 1440×900 and 568×320.
- Browser-fixture answer submission/reveal with correct/wrong states and a lead change; long question/passage/answer scrolling by keyboard.
- Explicit computed-color checks for matching white portrait borders, black tracks, score/fill colors following the lead, and absence of the horizontal counter.
- Targeted component lint and client production build.

Evidence is recorded locally in `logs/live-arena-browser-tests.log`, `logs/live-arena-qa.log`, `logs/live-arena-lint.log`, `logs/live-arena-build.log` and the `logs/live-arena-*.png` screenshots. These checks exercise the real client components with browser fixtures; no new backend or deployment behavior is claimed. Work remains local, solo; VPS and XP work remain paused.

## Proposed additions — not implemented

These are options for a later product decision, not an expansion of the current implementation scope. Existing answer review, incorrect-only filtering, following, friend challenges and tournaments already exist; the proposals below extend them.

1. **Explain the mistake.** Extend post-match review with a short rule, the reason the selected distractor fails, and one contrasting example. For the supplied question, explain “urge + person + to + verb” and how encouragement differs from an order. Use reviewed question-bank explanations. Keep this in review or untimed practice so a one-second ranked reveal is not overloaded.

2. **Turn mistakes into a short practice round.** Add a “Practise these mistakes” action to the existing review. Begin with the missed concept, then ask an authored variation with different wording. Show which concepts the player corrected on the results screen. Recalling studied material improved delayed retention in Roediger and Karpicke's experiments; applying that principle to a tailored practice flow is a product proposal, not a measured benefit of this app. [Original study](https://pubmed.ncbi.nlm.nih.gov/16507066/).

3. **Bring concepts back later.** Build a small due-review queue from previous mistakes. After a successful retry, ask about the concept on a later visit, adjusting the interval from performance. Celebrate completing today's review rather than pressuring users over missed days. Distributed-practice research supports spacing learning over time; the best interval depends on the intended retention period, so a fixed schedule should not be presented as universally optimal. [Research synthesis](https://pubmed.ncbi.nlm.nih.gov/16719566/).

4. **Show topic understanding separately from match rating.** A topic page could show accuracy over recent eligible answers, mistakes corrected and later-review accuracy. Reported speech could break down into tense changes, pronouns and reporting verbs, once the question bank has those tags. Expose sample sizes and avoid declaring mastery from one match. A match loss can still reveal useful learning progress.

5. **Make comeback moments feel earned.** Add short, finite celebrations for an actual lead change, a new personal best or a verified correct-answer streak. Keep celebrations near the portraits or in results so they leave reading space clear. The current fire means “leading”; use a distinct, labeled treatment if a future streak effect is added.

6. **A shared daily challenge.** Offer ten curated questions around a clear theme such as “Reported speech traps.” Everyone receives the same difficulty mix, followed by concise teaching notes and a personal comparison against previous attempts. Curated questions and explanations matter more than another general leaderboard. Any schedule or competition window would need explicit product/backend work.

7. **Cooperative friend rounds.** Extend friend play with a team mode: both players answer independently, their correct answers advance a shared target, and review highlights concepts both missed. It would need a separate mode and scoring contract. This adds a reason to play together beyond beating a friend.

8. **An untimed confidence option.** In practice, optionally mark an answer “Confident” or “Guessing.” Review can prioritize confident mistakes and revisit correct guesses. Keep it quick and optional, with no ranked-score advantage. Success should be assessed through later answers, not through a confidence badge alone.

Recommended order: richer explanations → practice from mistakes → delayed review → earned comeback/personal-best celebrations → topic understanding and curated/cooperative modes. Evaluate learning with performance on later, varied questions; evaluate enjoyment through voluntary repeat play and feedback. Visual effects alone do not establish an educational benefit.

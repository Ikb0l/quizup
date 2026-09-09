# People and profiles — design

This milestone follows R03/R10 for People and R05/R15 for profiles in the [screen plan](../../QUIZUP_2026_SCREEN_PLAN.md). The user's supplied screenshots remain the primary reference.

## Composition

People uses a coral header, dark background, prominent player identity and a large framed portrait with previous/next controls. Search and relationship sections sit above it; real friend/request/challenge actions sit directly below it. Additional results use compact rows. The portrait has a bounded width so its actions remain close on desktop.

My Profile and public profiles use a photographic library cover, circular portrait, name, current configured rank and rating, followed by strong actions. My Profile has Overview, Topics and History sections. Three large values summarize matches, wins and win rate; actual rating progress and performance follow. Played-topic records and privately followed topics are separate collections.

The library image is an original decorative default shared by profiles. It does not represent a user's location or uploaded cover. Actual avatar URLs are used when available; missing or failed photos show initials. See [asset provenance](ASSETS.md).

Space Grotesk, Inter, charcoal surfaces, coral chrome, restrained borders and white primary actions continue the preceding match/discovery work. Dialogs use the same dark surfaces, readable type, focus containment and Escape behavior. In-progress mutations prevent duplicate submission and accidental dismissal.

## Data and interaction contracts

- People initially exposes existing friends, username/display-name search, requests and blocked users. Recommendation, demographic and shared-interest data are not invented.
- A friendship is mutual. UI labels say Add friend and Requests; they do not relabel it as one-way following.
- Challenge eligibility uses actual friendship, presence, pending invitation, cooldown and match state. The picker uses available server topics; the incoming invitation uses its server expiry.
- Public routes are `#/players/:userId`. The public identity store is separate from My Profile and discards obsolete responses after target/account changes or unmount.
- Authenticated strangers may read the limited public identity projection: user ID, username, resolved display name, resolved avatar and current rating. Detailed statistics retain the existing self/mutual-friend authorization. Blocked users in either direction, disabled users and unavailable identities receive an unavailable response. Failure to check visibility fails closed.
- Editing a name/avatar uses the existing profile update RPC. Search and public profiles resolve the same saved overrides. A zero rating is preserved.
- History shows persisted match summaries and pagination. Opening a summary shows its recorded outcome, topic, score and rating change; human opponents can open a public profile. No past question sequence is reconstructed from summary data.
- Browser Back restores the People tab and query, including after reloading the public profile. Friends presence and invitation handling remain owned by the application while moving between screens.

## Boundaries

This milestone supplies the supported portions of S33–S35, S37, S39–S40 and the friend challenge chooser/invitation. Progression XP, earned/equipped titles, recommendations, people filters, player reports, direct chat, historical question review and cover upload require separate capabilities. Current rank/MMR is displayed explicitly and is not converted into a fictional level.

The rest of P4, account entry and the broader notification/settings redesign remain tracked in the main plan. Round count, timing and scoring continue to come from existing admin/server configuration.

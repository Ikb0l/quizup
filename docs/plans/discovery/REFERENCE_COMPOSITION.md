# Screenshot composition correction

2026-09-05. This pass changes the actual screens and navigation. The supplied screenshots in `C:\Users\IKBOLJ0N\Desktop\images` are the composition source. Reference IDs and filenames are in [the screen plan](../../QUIZUP_2026_SCREEN_PLAN.md#2-reference-inventory).

## What the screenshots establish

| References | Observed structure | Implementation and remaining difference |
|---|---|---|
| R01, R13, R16 | Coral centered toolbar; illustrated browse banner; white collection rows; square topic art; name and parent category below; See All at the section edge. | Topics now opens with collections. A collage uses real topic artwork; shelves come from actual subjects, children, follows and admin featured topics. All topics and search open a compact catalog. No invented New/Trending labels without supporting data. |
| R04, R14 | Topic name/tagline above square artwork on the left; three stacked white Play/Follow/Rankings buttons on the right; red/green/purple action identity; progress and three statistics; white content below. | Topic detail uses that composition. Games, wins and rating are actual available statistics. Admin gameplay values are below the identity/record block. XP, unique questions completed, public follower totals and titles are not substituted with fabricated numbers. |
| R15 | Left settings gear; centered brand; search/chat on the right; compact dark identity with avatar left; three large stats; immediately followed by white followed-topic tiles. | Home and My Profile now use the compact identity and white topic section. My Profile opens on Topics; detailed performance and history remain available. Home links directly to My Profile. Existing Home admin sections follow the personal block in their configured order. |
| R05 | Large public photo cover; centered circular portrait; identity; award ribbons; direct social actions at the bottom; white content after the cover. | Public Profile keeps the photo cover and circular portrait, displays actual rating, and puts profile details on white. The displayed rating band is decorative presentation of real MMR, not a historical QuizUp achievement. Custom cover uploads and earned titles remain future capabilities. |
| R03, R10 | Purple or photo-backed People stage; name/title/location above a layered white portrait frame; previous/next arrows; primary social actions; mutual interests below. | People uses the purple stage and layered frame, with working search, friend requests, profile navigation and existing friend challenges. Real uploaded photos are used; absent photos get deterministic monograms. No fake demographics, last-seen times or mutual interests. |
| R06, R07 | People filter panel anchored at the left toolbar control; segmented choices; age/distance controls; topic interests; explicit Apply/Cancel. | Studied as a separate interaction, not copied into Settings. Demographic/location filters need their data and product rules; this pass does not publish nonfunctional filter controls. |
| R02 | A white post feed with author/topic context, timestamps, reactions, comments and Play; compose/search/chat in the toolbar. | This is a community feed, not the same thing as a notification inbox. The new Activity tab contains the existing real notifications. Posts/comments/chat remain the agreed later social work. |
| R09 | Topic play overlay keeps topic identity above Play Now; friend search and portrait chooser below; close returns to topic. | Existing real setup/challenge dialogs remain connected to Play. No new fake opponent chooser was inserted in this pass. |
| R11 | Full-screen opponent search with map imagery and a single search state. | Delivered September 6: the real Search action opens a full-screen dark country map, one gold search status, elapsed time and Cancel. The own-avatar scan is decorative; candidate player locations require backend data. |
| R08 | Opposing player identity blocks separated by a large central lightning emblem and rule; focused screen without bottom navigation. | Delivered September 6: actual server players appear in the upper-left / lower-right portrait composition, separated by a full-width white rule and large lightning seal. Shared joining/countdown presentation keeps server timing. |
| R12 | Topic and outcome first; two portraits and scores; winner/loser colors; prominent Rematch, Another Opponent and View Results. | Existing results/rematch/review behavior remains. A decorative rankings trophy is not a replacement for this result screen. |

The screenshots contain different versions: R02 changes the first two destinations, and some People images have another five-tab arrangement. The predominant supplied layout is now used: **Home / People / Play / Topics / Activity**. Play is a centered lightning action. The bar remains white on topic/profile pages. My Profile is reached from Home identity and Settings, with Home active while viewing yourself. `#/profile` remains valid; `#/activity` is reloadable. Search occupies the right of the toolbar, and My Profile/Home settings remain on the left. The chat slot is reserved for working chat, not filled with an inert button.

## Modern treatment within those structures

- Space Grotesk and Inter, centered readable toolbar titles, accessible colored actions and visible keyboard focus.
- Smaller square illustrated tiles on white, with real category/page motifs. Admin icon URLs still take precedence.
- Dark identity and topic stages use restrained texture; People has its own purple stage. These do not turn all lower content into dark panels.
- Wide screens retain the same hierarchy within a bounded canvas. Collections become longer rows; standings can sit beside the podium.
- Loading, unavailable data, failed writes, empty collections and long localized names are real layout states.

## Behavior carried through the redesign

Search and collection state are saved on browser history entries, including a trip through topic rankings. Topic Follow persists through reload. Topic Play opens the existing real setup. Public profile and friend challenge permissions are unchanged. Activity uses the real notification store, preserves tournament destinations, supports read/unread views, and shows a failed save without pretending the item is read. Generated data in QA is limited to browser fixtures.

## Review boundaries

The screenshots guide composition; this is not a claim of pixel identity or completion of all 51 screen families. Chat, one-way player following, public topic follower totals, XP/titles, community posts and People recommendations still require functionality. Tournaments and account entry still need their full visual pass. The old APK asset catalog is not shipped as product artwork.

## Validation artifacts

- `logs/reference-journey.cjs`: actual topic search/Back, persisted follow, real setup entry, topic rankings, profile/settings return; controlled Activity write failure/success.
- `logs/reference-responsive.cjs`: English/Uzbek at 320, 390, 768, 1280; Home, Topics, topic detail, profile, Activity, rankings, Settings, Season, catalog, populated People/public profile and long names.
- `logs/reference-accessibility.cjs`: Lighthouse accessibility on nine routes; browser axe checks include populated People/public profile.
- `logs/reference-*.png`: rendered browser screenshots. QA fixtures and local test profiles are not production sample content.

Final results: the client production build, targeted ESLint and `git diff --check` pass. The interaction journey passes against the local app; the Activity failure/retry case uses a browser-only fixture. Responsive checks report no horizontal overflow at the four widths in both languages. Lighthouse accessibility is 100 on all nine audited routes; the Home accessible-name issue was corrected and re-audited. Populated People/public-profile axe checks have no WCAG violations. The final visual pass corrected narrow Uzbek section headings and checked long public names. These checks establish working behavior and basic accessibility, not an AAA quality certification.

## Artwork provenance

Existing Tenses, Grammar and library artwork is documented in [match assets](../match/ASSETS.md). New book/page covers, navigation symbols, tier crests and fallback monograms are native SVG/CSS drawn for this project. They are decorative, not invented player achievements.

The rankings trophy completes the earlier visual work: `client/public/art/championship-trophy.webp`, 640 × 640 with alpha, 112,966 bytes. Original generated PNG: `/home/ikbol/.codex/generated_images/01a07174-6f3c-7541-8eb9-b108ec434381/exec-e0ac5033-60b8-40b0-abc4-84e8587ba104.png`. The source is preserved; only delivery resizing/WebP encoding was performed. The trophy is an original illustration, not extracted QuizUp art.

Generation prompt:

```text
Use case: stylized-concept. Asset type: original transparent game UI hero artwork for a lively premium modern trivia competition app inspired by QuizUp. Create a single beautifully crafted sculptural CHAMPIONSHIP TROPHY: polished warm gold cup with strong flared handles and a small ivory lightning-bolt emblem inset into the front, mounted on a deep coral enamel and brushed charcoal base. At its foot arrange three small tasteful knowledge objects: an ivory Aa letter block, a cobalt blue faceted quiz gem, and a coral bookmark on a small midnight-blue book. A few small gold and coral confetti strips at the sides give controlled celebratory movement. Art-directed premium 3D mobile game key art, physically convincing metals and enamel, crisp material highlights, rich cobalt reflections, warm rim light, dynamic three-quarter perspective, confident and joyful without toy-like faces or childish blobs. Center the trophy, entire silhouette inside the frame with breathing room, square canvas, object fills about 85 percent. GENUINELY TRANSPARENT alpha background, no colored or checkerboard background. No people, no faces, no words except the optional tiny Aa block, no numbers, no logos, no UI, no caption, no watermark. Clear readable silhouette at 160 pixels; strong beautiful object, not a flat icon.
```


September 6 match refinement: R12 now governs the result colors and action hierarchy, and the question/reveal pair keeps content positions stable. Motion is implemented across match entry, questions, answers, scores, outcomes and rematch waiting. [Composition, motion triggers and verification](../match/MOTION.md).

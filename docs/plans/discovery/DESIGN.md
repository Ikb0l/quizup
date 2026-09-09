# Discovery design foundation

palette: PAL-004 with reference coral adaptation
type-pairing: TYP-004 (Space Grotesk + Inter)

`discovery.css` provides the discovery layout and light tokens; `discovery-presentation.css` supplies the updated coral chrome and compact Home composition. `arena-theme.css` supplies shared charcoal/coral tokens; `topic-presentation.css` applies the supplied topic screenshot's composition. This separation scopes the presentation without changing the legacy social and competition destinations.

Home and Topics use light content surfaces, dark text, coral headers, straight image tiles and concise headings. Home's quick-match section uses a dark illustrated feature. Topic Detail uses a dark line pattern, centered identity, cover beside stacked white actions, and actual record values. The core match journey continues the same direction in `match.css`.

Fonts are self-hosted Space Grotesk display and Inter body, with Latin/Latin-ext subsets and OFL licenses. Headings use fluid rem sizes; search inputs remain 16px. Spacing uses the existing 4/8/12/16/24/32/48px scale. Topic grids use 2 columns on narrow phones, 3 at 600px and 5 at 950px.

States include visible focus, native buttons/search, loading/retry/empty views, disabled follow during network operations, confirmed persisted follow, unavailable topics, image fallback and reduced motion. Uploads supplied by the admin override built-in artwork. Neither illustrations nor placeholders are presented as live activity, actual people or fictional statistics.

See [art direction](art-direction.md), [match design](../match/DESIGN.md) and [asset provenance](../match/ASSETS.md) for the reference correspondence and current scope.

# Match journey design

palette: PAL-004 dark interpretation, with the user's reference coral override
type-pairing: TYP-004 (Space Grotesk + Inter)

The user explicitly asked for a closer QuizUp resemblance after reviewing the first implementation. The supplied screenshots now determine the composition, contrast and visual identity. The modernization uses sharper typography, restrained corner radii, responsive spacing and original topic artwork. It does not replace the source composition with generic cards.

`arena-theme.css` supplies charcoal surfaces, off-white text, coral emphasis and accessible green/red outcomes. `match.css` implements the layouts; `topic-presentation.css` implements the illustrated topic page. Display and body fonts are self-hosted. The question surface uses a quiet dark gradient; only topic and dialog surfaces use the restrained original line pattern.

| State | Composition and behavior |
|---|---|
| Topic | Coral header, centered topic title, square cover on the left, stacked white Play/Follow/Rankings actions on the right, and three actual record values. |
| Setup | The selected cover and title, ranked/practice choices, optional subtopic selection, effective admin count/time and one start action. |
| Search | Circular player identity and an unknown opponent, honest search status, elapsed time and cancel. |
| Introduction | Player identity at the upper left, opponent at the lower right, a horizontal rule with a central lightning seal, and server countdown. Practice uses one identity. |
| Question | Portraits and scores flank a circular server timer; numeric round progress, centered question and large white answer panels. A reading passage occupies its own collapsible panel, alongside answers on desktop. |
| Answer sent | Selected answer stays visible and locked. Opponent status discloses that they answered without exposing their choice. |
| Reveal | Correct and selected options use text/icons plus green/red states; actual points, explanation and round outcomes remain visible. The next server question takes priority over animation. |
| Results | Large outcome heading, circular identities, prominent actual final scores, rating changes, accuracy/time, available rematch, another opponent and review. Practice uses its stored record without a ranked delta. Spectators see a neutral result. |
| Review | This session's questions, answer outcomes, explanations and passages in a matching dark dialog. |
| Leave / recovery / resume | Accessible dark dialog surfaces with focus containment, clear consequences and actual reconnect/rejoin behavior. |

## Reference correspondence

The primary source is the user's `Desktop/images` collection: `enhanced_screenshot_1.png` (topic); `631118ec-2118-46df-90da-ad4ef538042c.png` (play selection); `58558241-9374-4ffd-9b80-9e7d25de2474.png` (versus introduction); `921e53eb-6ee1-48b2-bd66-e0af470f328f.png` (results). A supplementary [original question screenshot published by KMUW](https://www.kmuw.org/your-move/2014-03-13/show-off-your-knowledge-in-quizup) informs the central timer and answer panel composition. Reference screenshots are not shipped as app assets.

## Interaction and content constraints

Layouts scroll vertically and handle 320px phones through desktop widths. Progress stays numeric for hundreds of rounds. Correctness uses text and icons as well as color. Native controls, visible focus, Escape behavior and reduced motion apply throughout. Uploaded avatars fall back to initials; no fabricated people, locations, XP, levels or follower counts appear. Count and pacing come from actual server/admin configuration.

Small text on white actions uses dark red; text on the coral header is charcoal. This retains the reference colors with legible contrast. Full color pairs and optimized image provenance are recorded in [ASSETS.md](ASSETS.md).

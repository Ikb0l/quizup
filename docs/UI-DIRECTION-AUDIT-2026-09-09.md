# Visual direction audit — September 9, 2026

The user finds the current pages visually inconsistent, with weak button distinction, too much white on Rankings and typography that feels thin. This is the initial design recommendation checkpoint. The later user-directed implementation is recorded in [reference UI delivery](REFERENCE-UI-2026-09-09.md). The prior mobile tests establish working flows and responsive behavior, not acceptance of the app's visual style.

## Observed on the running local app

Home, Rankings, People and Settings were inspected at 390×844; Rankings was also inspected at 1280×900. The original inspection used ignored `logs/ui-direction-*` artifacts; those names have since been recaptured with the final implementation.

- Rankings has a white canvas, white personal-position card and white selected period. The pale borders and similar surfaces weaken grouping. Its podium lacks a distinct stage.
- Rankings period controls are 13px/400, with 13px/600 for selection. Main section headings are already 19px/700; increasing every heading alone will not solve the weak supporting hierarchy.
- People/Rankings secondary buttons use white backgrounds with `--reference-line` borders; the page itself uses the same white. Filled primary actions are stronger, but action hierarchy varies between screen families.
- Home combines a coral header, dark identity/tournament section and white content. Settings uses a fully dark surface and a different heading scale. The transition lacks a shared page structure.
- Shared styles, arena styles and later page-specific overrides define overlapping color and component rules. Consolidation should replace conflicting rules as pages are migrated.

## Recommended direction

Use a bold QuizUp-inspired visual system: colored headers, charcoal feature panels, a softly tinted page background, clearly separated content surfaces and strong filled primary buttons. Keep one action accent throughout the app, with medal/game-result colors reserved for their meanings. The exact palette is pending the user's preference; the asynchronous question offers bold mixed surfaces, mostly dark or mostly light. Do not treat the preselected option as user approval.

| Foundation | Proposed rule |
|---|---|
| Surfaces | Distinct page, content, inset control and feature-panel roles; avoid giving all four the same white |
| Typography | One main UI family; bold headings/scores, semibold controls, darker and more readable supporting labels; verify EN/UZ on phones |
| Buttons | Consistent filled primary, visibly bounded/tinted secondary and text-only tertiary variants, including selected, pressed, loading, disabled and focus states |
| Layout | Shared header, tabs, gutters, section spacing, card radii and icon sizing across screen families |
| Rankings | Distinct podium panel, clear first/second/third hierarchy, prominent personal rank and compact readable standings |
| Motion | Short feedback tied to actions; preserve stable layouts and the user's original sound set |

Build the system through Rankings first, then Home and People. Use these as visual reference pages before migrating Topics/detail, Profile, Tournaments/detail, Season, Activity, Settings, chat and all dialogs/loading/empty/error states. Review actual screenshots and touch interactions during the rollout, alongside existing functional regressions. Keep the accepted gameplay spacing and stable sticker/reaction behavior.

Text and necessary control/state indicators should meet the relevant [WCAG text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) and [non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) requirements. Visual hierarchy and recognizable buttons also need human review even where a minimum contrast check passes.

Work remains local and sequential, without sub-agents. XP and VPS deployment remain paused.

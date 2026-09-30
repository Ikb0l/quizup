# Visual assets — September 5, 2026

## Original topic covers

Both covers were made using the built-in image generation tool in **generate** mode (no reference-image editing). They are topic illustrations, not UI mockups. The generated originals were retained in the local generation directory. Delivery copies are 768 × 768 WebP, encoded at quality 86 using ffmpeg without compositing or creative image edits.

| Asset | Delivery path | Size | Use |
|---|---|---|---|
| Analog clock | `client/public/art/tenses-cover.webp` | approximately 63 KiB | Tenses topic cover |
| Sculptural Aa | `client/public/art/grammar-cover.webp` | approximately 58 KiB | English/Grammar topic cover |
| Original line pattern | `client/public/art/quiz-pattern.svg` | under 2 KiB | Restrained topic and dialog background |

`TopicArtwork` always prefers the topic's admin-provided `iconUrl`. Built-in covers are selected by the relevant topic ID/name. Other topics retain a native subject symbol or initials. If an image fails, a native symbol remains visible. A complete cover library for every future topic has not been created.

### Tenses generation brief

Single square finished topic cover for TENSES, with no UI, text, numbers or logo. Ivory ceramic analog dial with graphite tick marks, coral-red aluminium hands and a metal case. Three offset dark disks behind the clock. Charcoal background with a broad coral arc. Premium editorial 3D/product-photography treatment, strong contrast, subtle material texture and mature composition. No cute shapes, pastels, sparkles or toy appearance.

Original file: `/home/ikbol/.codex/generated_images/01a07174-6f3c-7541-8eb9-b108ec434381/exec-9d2715fc-e425-4046-bc7c-225aae5cdbd9.png`.

### Grammar generation brief

Single square English Grammar topic cover. Only the letters Aa: a large classic serif sculptural capital A and lowercase a, made from ivory stone/ceramic with sharp serifs and visible material texture. The A stands behind the overlapping lowercase a. Deep saturated coral matte background, dark graphite plinth, directional light and long shadows. Premium editorial 3D still life. No UI, captions, cute styling, pastels, sparkles or plastic.

Original file: `/home/ikbol/.codex/generated_images/01a07174-6f3c-7541-8eb9-b108ec434381/exec-ee3ec85b-4724-44e4-9e68-f9f15f1ac303.png`.

## Fonts

The September 6 experience pass uses Plus Jakarta Sans for shared display and body tokens. Variable 400–800 Latin and Latin-ext subsets are self-hosted as `plus-jakarta-sans-latin.woff2` (27,348 bytes) and `plus-jakarta-sans-latin-ext.woff2` (21,728 bytes), with the main Latin subset preloaded. Inter remains the fallback. The SIL Open Font License is retained in `client/public/fonts/plusjakartasans-OFL.txt`; source and license come from the official [Google Fonts directory](https://github.com/google/fonts/tree/main/ofl/plusjakartasans). `quiz-fonts.css` preserves the supplied Unicode ranges, including Uzbek modifier-letter apostrophes. The earlier Space Grotesk assets remain in the repository but their stylesheet is no longer imported.

## Reference material

The user's `C:\Users\IKBOLJ0N\Desktop\images` screenshots are the primary design reference. The supplementary [KMUW QuizUp question screenshot](https://www.kmuw.org/your-move/2014-03-13/show-off-your-knowledge-in-quizup) is retained only in ignored local QA files as `logs/quizup-question-reference.png`; it is not served by the application. No stock portraits are substituted for real players.

## Principal contrast pairs

- Off-white `#f7f8fa` / charcoal `#141920`: body and display text, 16.61:1.
- Muted `#b0bac7` / raised `#2a323e`: secondary text, 6.58:1.
- Charcoal `#141920` / coral `#ff5058`: header and navigation play icon, 5.50:1.
- Dark red `#c72533` / off-white `#f7f8fa`: primary action labels, 5.28:1.
- Green `#54d5ad` / dark green `#153b33`: correct answer, 6.74:1.
- Pink `#ff9298` / dark red `#45272e`: incorrect answer, 6.20:1.

## Search map — September 6, 2026

`client/public/art/search-world-map.svg` (455,703 bytes) is a native vector map derived from Natural Earth's [1:50m country polygons](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson). Natural Earth makes its map data available in the [public domain](https://www.naturalearthdata.com/about/terms-of-use/). The source was downloaded on September 6, 2026.

Conversion: project longitude/latitude into a 1000 × 1000 Mercator square, clamp latitude at ±85°, simplify each projected ring using Douglas–Peucker with a 0.14-unit tolerance, round coordinates to one decimal place, and retain polygon holes with even-odd fill. Country polygons use charcoal fill and dark borders. The app crops the local SVG responsively and applies a dark footer fade; no external map tiles, map SDK, runtime API key or location permission are involved.

Composition follows the user's R11 screenshot `8fd8c9eb-c6f9-4260-960f-de1e1c22502d.png`. The centered own-avatar marker and expanding rings are a decorative search indicator, not a geographical location. The backend currently supplies no candidate locations/presence list; other players' map pins are not fabricated. The real opponent appears in the R08 introduction after server player data arrives.

### Previous Uzbekistan search map

The local-only presentation now uses `client/public/art/search-uzbekistan-map.svg` with a separately rendered city overlay. The user explicitly requested a simulated Uzbekistan search animation; city pulses represent decorative scan points, with no named pretend players or GPS collection. Actual opponent identity appears only after matchmaking. The avatar is a search identity below the map, separate from geographical markers.

The outline and city positions come from Natural Earth country polygons and populated places. The map uses a local equirectangular projection corrected at 41°N. Source URLs, public-domain attribution and conversion notes are in `client/public/art/search-uzbekistan-map.LICENSE.txt`. The SVG is served locally, with no map tile service or API key. Camera motion, scan and city pulses stop under reduced motion or while the tab is hidden. The user requested no pause/resume control on this screen.

### Full-screen world search — September 30, 2026

The user supplied QuizUp frames showing a large Mercator world map travelling eastward behind fixed search controls, with coloured avatar pins appearing along the way. `SearchWorldMap.tsx` now renders that composition using two identical world tiles and one continuous 72-second CSS translation. The second tile completes the circuit without a jump; 12-second staggered avatar arrivals repeat in phase at the seam. Pins share their tile's coordinate system, so they stay attached to the land.

`client/public/art/search-globe-map.svg` is generated offline by `scripts/generate-search-globe.py` from the existing Natural Earth country dataset. The script retains country boundaries and polygon holes, simplifies coastlines within 0.45 projected pixels, and uses the reference's dark olive land colour (`#2e352d`). Attribution and source information accompany the SVG. Existing illustrated avatar assets provide decorative portraits; these are not online-player or GPS data.

The world component is memoized independently of the elapsed timer. Motion uses CSS transforms and opacity, plus occasional SVG stroke trails, stops under either reduced-motion preference, and pauses with tab visibility. No map SDK, network tile service, location request or JavaScript animation loop is used. A fixed lower portrait, compact bot action, and readable foreground remain in the established search layout. Browser checks cover full background coverage, pin anchoring, staggered arrivals, the loop boundary, mobile/landscape controls, cancellation and reduced motion.

The 24 decorative pin locations live in `client/src/lib/gameplay/searchWorldPins.json`. Each tip is checked against the actual rendered SVG coastline in browser coverage; approximate offshore placements and islands omitted by simplification were replaced with inland locations. Three arrival variants, brief connection trails, and a land-masked light sweep add variety. A longer wait strengthens arrival ripples without showing invented progress or player counts.

Wide desktop screens fit longitude across the viewport and latitude to its height, applying identical scaling to the map, paths and pin coordinates. This keeps northern and southern land visible without showing two complete worlds side by side. Phones retain their close Mercator framing. Geometry and wrap coverage are checked at laptop, 1916 × 905, 2560 × 1440 and ultrawide sizes.

`useMatchHandoff.ts` provides a short visual transition only when authoritative countdown data supplies the real opponent. It preserves a frozen search backdrop, moves the real portraits into their existing intro positions, then into the scoreboard. It never delays a server phase or question. Copies ignore pointer events and are removed on phase changes, resize, backgrounding or cleanup; reduced motion skips them. Existing match-found sound and sound preferences remain the sole audio source.

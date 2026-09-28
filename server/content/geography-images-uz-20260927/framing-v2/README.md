# Geography artwork: framing revision

This is the current published set of 254 images: 194 flags, 25 country outlines, 25 regional maps and 10 location true/false maps. Question IDs, wording, choices and correct answers remain unchanged. `questions.json` and `image-manifest.json` contain the current immutable image IDs and hashes.

Flags use their native proportions without an added canvas border. Genuine white fields remain part of the flags; Nepal's transparent outer area uses the app's dark background. Maps use dark water, muted neighboring countries and orange targets. Outlines and regional maps fill more of the frame. Location questions have a regional closeup with a separate world locator. No geometry was stretched to make narrow countries wider.

The images total 10,798,164 JPEG bytes. Each is below the app's 96 KiB limit and passed the server's strict JPEG validator. 252 images have a 1280-pixel long edge. Bhutan's flag is 1152 × 768, and Canada's location image is 1152 × 769, preserving their detail within that limit. Minimum JPEG quality is 84; Bhutan uses 86. The manifest records each asset's actual dimensions, quality and hashes.

All 194 flags were visually checked in contact sheets. All 60 geography visuals were independently inspected at phone size, with corrected South Africa and Australia closeups rechecked. Browser verification covered 35 combinations of seven representative real assets and five viewport sizes, including portrait, square and very wide flags. The frame keeps the complete image at its native aspect ratio with a transparent background. This is browser verification, not a claim of testing every physical device.

Sources and licenses are documented in the [original pack](../README.md) and its `sources/` directory. The artwork was rendered from factual SVG and geographic vectors, not generated with AI. The renderer is `scripts/render-geography-question-images.py`. Detailed review and publication evidence is under `logs/geography-framing-20260927/` in the repository.

Publication used a full database backup, a rolled-back rehearsal and a guarded transaction. Readback matched all 254 image byte streams and question image metadata; an immediate rerun updated zero rows. Existing image assets remain available for matches and history that reference them. Other questions, categories and match settings were preserved.

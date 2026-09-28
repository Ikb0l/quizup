# Geografiya: Uzbek image-question bank

The current published artwork and question/image metadata are in [`framing-v2/`](framing-v2/README.md). That revision removes added flag borders and enlarges map targets. The original assets below remain an archive of the first publication.

254 original questions: 194 flag MCQs, 25 country-outline MCQs, 25 highlighted-map MCQs and 10 location true/false questions. The country catalogue includes 192 UN members, Palestine and Vatican; Israel is excluded from targets and answer choices as requested. Territories outside this catalogue are not separate quiz targets.

Question text, choices, indexed answers, explanations and image descriptions were individually authored and read by the editorial team. Question banks and question-generation APIs were not used. The artwork uses existing factual vector datasets; these images are not AI-generated. Similar flags receive regional hints where needed. Questions never require reading tiny text inside an emblem.

Every original JPEG is 1280 × 854 pixels, with native flag proportions preserved inside that canvas. All original images satisfy the app's 96 KiB limit and strict JPEG parser. JPEG quality is 92 for 251 images, 88 for two, and 82 for one. Original SVGs are retained for regeneration. Images were visually inspected, including simulated phone-size previews; this does not claim testing on every physical device.

`questions.json` contains portable question/image metadata. `questions-review.csv` is for editorial review. `image-manifest.json` records dimensions, compression quality and content/file hashes. `images/` contains game assets and map/outline SVG originals; `sources/flags/` contains the selected flag originals. Review reports record actual row and image coverage, findings and resolved corrections.

Artwork sources:

- [Country Flags](https://github.com/hampusborgos/country-flags): original-proportion SVG artwork; its README documents Wikimedia origins and public-domain status. The downloaded archive hash is recorded in `sources/source-manifest.json`.
- [Flag Icons](https://github.com/lipis/flag-icons): initial inspection/reference collection, MIT license retained in `sources/flags-license.txt`.
- [Natural Earth 1:50m countries](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-countries-2/): country geometry used to draw our outlines and maps. [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/) place its data in the public domain. These are generalized maps of de facto boundaries; they are not survey or legal boundary documents.
- Afghanistan, Kyrgyzstan and Peru use current national-design SVG overrides from Wikimedia Commons. Honduras uses the turquoise national design mirrored by FlagCDN and checked against Honduras public institutions. Exact URLs and source notes are in the source manifest and review reports.

Publication uses a full database backup, a transaction rolled back as a rehearsal, normal row audit/revision triggers, an idempotent import and complete database readback of all question fields and JPEG bytes/hashes. Existing categories, banks and global match settings are preserved.

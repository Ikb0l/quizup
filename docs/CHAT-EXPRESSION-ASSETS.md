# Chat expression data and assets

The emoji catalogue is generated from **Emojibase Data 17.0.0** (MIT) and **Unicode CLDR 48.2.0** Uzbek annotations and derived annotations (Unicode-3.0). It contains 1,914 base emoji and 3,944 sequences including skin-tone variants. Every included sequence has an Uzbek label; search also retains the English labels and aliases.

The client renders Unicode emoji and bundles the Noto Color Emoji v40 webfont as a local fallback. It loads the generated catalogue when the picker opens and serves it from the application bundle. No external lookup receives a user's message or search text.

Run `node scripts/build-chat-emoji-data.cjs` from the workspace root to regenerate it. The script checks the SHA-256 of each pinned input against `scripts/chat-emoji-sources.json` before generating `client/src/lib/chat-emoji-data.json`. Its optional downloaded source cache is under the ignored `logs/` directory.

Source and licence references:

- [Emojibase datasets](https://emojibase.dev/docs/datasets/), [Emojibase MIT licence](https://github.com/milesj/emojibase/blob/master/LICENSE).
- [Unicode CLDR JSON 48.2.0](https://github.com/unicode-org/cldr-json/tree/48.2.0), [Unicode licence](https://github.com/unicode-org/cldr-json/blob/48.2.0/LICENSE).
- Bundled notices: `client/public/licenses/chat/EMOJIBASE.txt` and `client/public/licenses/chat/UNICODE.txt`.

The picker interface is implemented within the app with the existing dialog focus handling and EN/UZ interface translations. Native `Intl.Segmenter` preserves grapheme boundaries when inserting into a selection. The picker uses the bundled color font; message text prefers the app/device fonts and falls back to it. No runtime font request goes to a third party. The Noto Color Emoji font is licensed under OFL-1.1, with its notice in `client/public/licenses/chat/NOTO-EMOJI.txt`. The 10 Unicode-range subsets total 2,058,000 bytes and load only when their glyphs are needed. `scripts/chat-emoji-font-sources.json` records the pinned Google Fonts v40 URLs and SHA-256 hashes; `client/src/styles/chat-emoji-font.css` references the local files.

## Static sticker catalogue

The first catalogue contains 16 unmodified Microsoft Fluent Emoji 3D PNG assets in two curated packs: Faces and Study & celebrate. They are bundled under `/stickers/fluent-v1/` in the client and admin apps; message sends accept only a catalogue ID and version. The upstream source is [microsoft/fluentui-emoji](https://github.com/microsoft/fluentui-emoji/tree/1ffb34c752ecf5d402f04cfb4b392c77f57c54bc), pinned to commit `1ffb34c752ecf5d402f04cfb4b392c77f57c54bc`, under the MIT license. Both apps retain the complete notice in `public/licenses/chat/FLUENT-EMOJI.txt`.

`scripts/chat-sticker-sources.json` records every source URL, SHA-256 checksum, immutable local path, dimensions, description and keywords. EN/UZ descriptions and search terms derive from the emoji/CLDR sources documented above. `node scripts/build-chat-stickers.cjs` verifies and reproduces the assets, and `node scripts/build-chat-expression-seeds.cjs` reproduces the catalogue and allowed-reaction seed in migration 059. The reaction allowlist contains complete emoji sequences and their variation-selector-free forms from the pinned emoji dataset; it does not accept arbitrary text.

Retire a sticker version by changing its `active` flag. Keep its catalogue metadata, licensed asset path and bundled file permanently for saved history and report evidence. The database rejects metadata edits to an existing version. Use a new version and path for replacement artwork.

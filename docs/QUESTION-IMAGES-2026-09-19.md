# Image questions — September 19, 2026

Implemented locally, without agents. No deployment or GitHub push.

## Authoring and player experience

- Admin → Questions → create/edit → **Add image**. Upload JPEG, PNG or WebP, preview the full picture, supply an accessible description, replace or remove it. Saving waits for upload; failed replacements preserve the previous image. Question previews and moderation evidence show the picture too.
- Images are optional content on existing question types, not another answer type. The current feature uses a picture with text answer choices. Existing text questions keep their layout and timing.
- The question and image appear during the authoritative two-second reading phase. Four choices use two columns below the picture. Portrait/landscape images use `object-fit: contain`; narrow screens retain 44px answer targets. Tap the image to enlarge it; Escape/close restores focus. The match clock continues while enlarged.
- Loading/failure states reserve the image area; failed reads offer a retry and the image description. Media requests never pause or extend the server timer. A slow connection can still delay an image; physical Telegram/iOS testing and network shaping were not performed.
- Image metadata follows normal/bot/practice/challenge question selection, tournament pools, reconnect snapshots, immediate reviews and archived reviews. Only current-question metadata crosses the realtime socket; bytes load through an authenticated media RPC and a bounded client cache.

## Storage and contracts

Apply `085_question_images.sql` with the versioned migration runner before starting the new runtime. It adds immutable `question_images` assets plus optional question JSON metadata and a generated foreign key. It is applied locally (84 migration files verified through 085, numbering gap 070).

`image` is null/absent, or `{ id, width, height, alt }`. Question create/update/import validate the asset ID against stored data, ignore caller-supplied dimensions, and require an alt description of 1–300 characters. Omitting `image` in a partial update preserves it; `image: null` removes it.

`question_image` RPC:

- `operation: upload, dataUrl`: authenticated content authors with `questions.create`; 30 requests/minute. The admin decodes up to 8 MiB/20 MP source images and re-encodes the entire picture, stripping metadata. The server independently validates JPEG structure, dimensions (32–1280 each) and a 96 KiB byte budget. Content-hash deduplication makes retries safe. The response contains the immutable ID and dimensions.
- `operation: read, id`: authenticated users, 180 requests/minute; returns a bounded JPEG data URL. Assets contain question illustrations, not private user media or answer metadata. IDs are opaque UUIDs; there is no listing API, remote URL proxy, external hotlink or filename delivery.

The question cache and match archives store small image descriptors, not repeated image bytes. Assets have no delete/overwrite RPC: old reviews and report evidence must remain readable when authors remove or replace an image. Do not prune assets solely because no current question uses them; archived reviews/reports can still reference them. Uploads abandoned before saving also remain stored; any future retention job must account for all these references.

JSON exports embed JPEG data so files remain portable to another database. Imports accept those bytes or an existing local asset ID, deduplicate assets and include image identity in the question import fingerprint. Admin imports are chunked by both row count and encoded byte size below the existing 512 KiB HTTP limit.

## Verification

- Server/client/admin builds and `npm run check` pass.
- Full server suite: 449 passed; 41 existing opt-in integration cases skipped.
- Focused client state/recovery tests: 20 passed.
- Browser match sequence + image tests: 13 passed, including the 320 × 568 layout, no early answer choices, image cache reuse, portrait/landscape display, retry, keyboard close/focus and transition back to text questions.
- Admin question editor and report tests: 9 passed.
- Live local admin browser uploaded a PNG, saved an image question, exported/reimported it and checked retry deduplication against PostgreSQL/Nakama. A real practice match delivered the image, recorded an exact 2000 ms reading interval, accepted an answer and retained the image in its completed archive after the question image was removed.
- Temporary QA topic/questions were archived; existing topic/question content was preserved. Screenshots and live verification logs are ignored under `logs/question-images-20260919/`.

Local player: http://127.0.0.1:5301. Local admin: http://127.0.0.1:3102. Nakama: port 17450; PostgreSQL: port 55440. Other applications and their databases were not changed.

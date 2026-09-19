# Topic artwork and library — September 20, 2026

Admins can upload their own topic images from **Topics → open/create topic → Upload image**. Drag and drop works too. The crop editor supports dragging, keyboard sliders, zoom/reset, and a guide for the center crop used by wide covers. Tile and cover previews appear before saving the topic. Closing the crop editor preserves the previous image.

Input is JPEG, PNG or WebP, up to 8 MiB and 20 megapixels; the shortest edge must be at least 128 pixels. The browser normalizes orientation, strips metadata, flattens transparency onto white, and creates a square JPEG no larger than 960 pixels and 96 KiB. The server independently validates JPEG structure, dimensions and metadata. Remote artwork URLs and fallback symbols remain supported.

Uploads are immutable, hash-deduplicated records in `category_images`; categories refer to them with `artwork_id`. Uploading prepares a reusable asset; **saving the topic** attaches it. Replacing or removing artwork from a topic does not delete an asset used elsewhere. The searchable, paginated image library permits reuse of prior uploads. It deliberately retains unused uploads for later use; removing a category image is not a permanent asset deletion.

`category_image` supports authenticated reads by opaque ID, with `categories.manage` required for upload/library enumeration. Requests and outputs are bounded and rate limited. Player artwork reads are lazy, cached, deduplicated and limited to four concurrent requests. New artwork is shared by discovery, topic detail, match topic artwork and community topic components. Category metadata includes IDs rather than inline image bytes.

The topic library now has compact image rows, 25 topics per page, global search (including ancestor names), status/type/structure filters, sorting, saved views, hierarchy breadcrumbs and group drill-down. Search/page state survives editor navigation. Reorder and archive controls live in row menus. Readiness handles nested groups; a new topic has no inherited children or question counts. The editor bounds its child-topic preview and links to the full group. Creating from a group preselects its parent.

Portable question exports also contain topic artwork bytes. Imports upload these in bounded requests, remap foreign asset IDs, deduplicate repeated images, and wait through media rate limits while keeping pause responsive. The topic hierarchy, references and questions still publish together through the existing transaction. An interrupted image preparation can leave a reusable upload in the media library, never a half-published category.

Migration **092_category_artwork.sql** is additive and required before starting the new runtime. It adds the media table/reference and updates the existing import/export functions. Run the standard migration runner and build the runtime, admin and player together. Do not edit this migration after deployment.

Verification artifacts, screenshots and backups are under ignored `logs/category-media-20260920/`. The migration and authoring/browser checks were run against a restored, isolated database before the working local upgrade. No VPS deployment or GitHub push is included in this change.

## Verified local delivery

Migration 092 is applied locally; the ledger verifies 91 files. The local runtime matches the built bundle. Content fingerprints match before/after: 1,171 questions, 13 categories (12 active, one archived), and zero tournaments. Fresh database/runtime backups and fingerprints are in the artifact directory.

- All three builds and repository checks passed.
- 96 admin tests passed; the 11 affected category tests were rerun after the final UI adjustments.
- 456 server tests passed; 46 environment-gated tests were skipped by the general suite. Two dedicated PostgreSQL tests were run separately and passed for topic artwork/import/export and existing export/media retention.
- 18 browser checks passed across authoring, invalid input, crop controls, image reuse/removal, backup restore/export, pagination, group browsing, mobile layout, actual player rendering/cached reads, and the final working-local smoke test.
- The isolated test Nakama/static admin services were stopped. Local player/admin/Nakama remain available on ports 5301/3102/17450. No production services were changed.

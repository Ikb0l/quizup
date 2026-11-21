# Data and media

## Included starter content

78,318 retained questions, topic and reward configuration, artwork and question-bank eligibility flags. Original players, chats, match history and competitions are excluded.

The large content, audio and image files live in versioned installation releases,
not in normal Git history. The release part manifest and the per-file kit manifest
provide SHA-256 checksums. The install script checks both the downloaded parts and
the extracted files before starting application services.

## Data created by your installation

Your accounts, progress, orders, uploads and other activity stay in your own
Docker volumes and private installation state. Cloning the source or downloading
an update does not synchronize that data back to the maintainer.

The clean content pack is for first installation. Do not restore it over a live
database to perform an upgrade. Use versioned migrations and a verified private
backup. Media source attribution and permissions are in [CONTENT-NOTICES.md](../CONTENT-NOTICES.md).

## Screenshots

README images are actual browser captures from working local/fresh installations.
They illustrate the current interface and may show explicit sample records or
empty initial states. They do not include production passwords or account tokens.

The installer reuses unchanged files from the existing shared recovery release.
The update contains only files absent from that baseline or with different hashes.
It assembles a new, verified immutable kit; it does not alter the original archive
or apply clean starter data over a live application database.

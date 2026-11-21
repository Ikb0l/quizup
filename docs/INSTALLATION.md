# Install QuizUP

## Requirements

- A Linux amd64 host with Python 3.11 or newer.
- Docker Engine and the Docker Compose v2 plugin, available to your user.
- Enough free disk space for downloaded parts, the unpacked release and Docker's
  image/volume storage. `distribution.json` records the measured download and
  unpacked sizes; content-heavy learning apps need substantially more storage
  than the retail/cafe apps.
- Internet access for release download, or all matching release parts offline.

Run `python3 install.py install` from the repository root. While a repository is
private, authorize GitHub CLI first (`gh auth login`) or provide `--parts-dir`.
Use exactly the baseline and update parts listed in `distribution.json`; both sets
are checked before assembly. The original archive is preserved unchanged.

## Shared baseline and smaller update

The first download includes the existing 14.3 GB baseline and the changed-file
update. The shared cache is `~/.cache/ikb0l-apps`; additional apps reuse it.
Allow at least 40 GB for the download/assembly cache, plus space for Docker images
and each app’s own database/media volumes. `--cache-dir /linux/path` selects another
cache location. Keep the assembled kit available while its instances are installed.

```bash
# Reuse an already extracted original baseline, downloading only the update:
python3 install.py install --base-kit /path/to/2026-11-17/deployment-kit

# Fully offline with an extracted baseline and downloaded update parts:
python3 install.py install --base-kit /path/to/deployment-kit --parts-dir /path/to/update-parts

# Download and verify the shared kit without starting Docker services:
python3 install.py prepare
```

## Addresses and login

Open `http://localhost:8085` for players and `http://localhost:8185` for
administration. Use the generated `BOOTSTRAP_ADMIN_ID` and `ADMIN_LOGIN_TOKEN`
on the administrator sign-in screen. The admin port is always web port +100.

Run `python3 install.py info` to find the private settings file. The file is local
to this instance; it must not be uploaded or placed in an issue. New installations
use separate project names, database volumes and generated secrets.

For a second instance, specify `--instance` and an unused `--port`. For a public
deployment, supply the intended `--origin` and follow [OPERATIONS.md](OPERATIONS.md).
Extract/install on a Linux filesystem. An NTFS drive may store download archives,
but it is not the recommended location for running a Docker development checkout.

## Interrupted downloads or installation

Completed parts with matching hashes are reused. An invalid part is downloaded
again. A failed extraction is removed without touching an installed instance.
If a power failure leaves a `.extracting` directory, inspect and remove only that
reported temporary directory, then retry. The application manager records restore
and media-seeding phases and refuses to reseed unrelated nonempty databases.

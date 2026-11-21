English | [O‘zbekcha](README.uz.md)

# QuizUP — Multiplayer Quiz Platform

![QuizUP — Turn a question bank into a community.](docs/banner.svg)

**Self-hosted multiplayer quiz platform with tournaments, question banks, learning content and an admin dashboard.**

QuizUP is for teachers, learning communities and organizers who want to run their own quiz platform.
You run the services, own the database and create your own accounts. The packaged
installation includes the application, database schema and required reusable
content; it does not connect to the maintainer's production database.

[Install](#quick-start) · [Screenshots](#real-application-screenshots) · [Configuration](docs/CONFIGURATION.md) · [Development](docs/DEVELOPMENT.md) · [Data and media](docs/DATA-AND-MEDIA.md)

## What it does

- **Play and practice:** Ranked and practice quizzes, question review, player profiles, rankings and match history.
- **Run competitions:** Tournament brackets, check-in, reconnect handling, organizer diagnostics, seasons and championship finals.
- **Protect question banks:** Private-bank eligibility, ordinary questions for casual events, publication checks, scoped reservations and policy-aware backup/import workflows.
- **Build a community:** Friends, follows, direct chat, reactions, notifications and moderation queues.
- **Own the administration:** Separate dashboards for content, users, categories, reports, game settings and competition operations.

## Quick start

The supported packaged path uses **Linux amd64**, **Python 3.11+**, **Docker Engine**
and **Docker Compose v2**. Docker must be running and accessible to your user.
Node.js is needed for source development, not for installing the bundled images.

Clone this repository and run the installer:

```bash
git clone https://github.com/Ikb0l/quizup.git
cd quizup
python3 install.py install
python3 install.py status
python3 install.py info
```

The installer reuses the existing shared baseline archive and adds the versioned
update containing changed or missing files. It verifies checksums for every part
and assembled file, loads the Docker images and creates a fresh isolated instance.

**First download:** the shared 14.3 GB baseline plus the smaller update. Other apps
reuse the same cache at `~/.cache/ikb0l-apps`. If you already have the extracted
2026-11-17 `deployment-kit`, add `--base-kit /path/to/deployment-kit` to avoid
downloading the baseline again.

**Private repository access:** authenticate GitHub CLI with `gh auth login` before
running the installer, or download the release assets through your authorized
GitHub session and use the offline command below. When both this repository and the shared download repository are public,
the same installer supports anonymous release downloads.

```bash
# Use the matching baseline AND update parts you already downloaded:
python3 install.py install --parts-dir /path/to/release-files

# Create an additional independent installation:
python3 install.py install --instance quizup-demo --port 8285
```

Read [INSTALLATION.md](docs/INSTALLATION.md) for addresses, storage planning and
private settings. A repository source ZIP alone does not include large audio/data
files; the installer obtains the matching release package.

## First run

Use the generated BOOTSTRAP_ADMIN_ID and ADMIN_LOGIN_TOKEN on the administration sign-in screen. The player and administrator use separate web ports.

1. Sign in to the administrator interface with the newly generated credentials.
2. Review the imported topics and question banks before opening registration.
3. Create a test player and complete a practice quiz.
4. Configure seasons and tournaments deliberately; the fresh season service begins paused.
5. Configure a Telegram bot only if you want Telegram Mini App entry.

There are no shared production passwords in this README. Your generated settings
are under `.local/installations/<instance>/installation.env`; `install.py info`
prints the exact path. Keep that file private.

## Included content and your own data

78,318 retained questions, topic and reward configuration, artwork and question-bank eligibility flags. Original players, chats, match history and competitions are excluded.

New users, progress, orders, uploads and other activity belong to your installation.
They are stored in its Docker volumes and private settings, not committed to Git.
The source licence and content permissions are documented separately in
[LICENSE](LICENSE) and [CONTENT-NOTICES.md](CONTENT-NOTICES.md).

## Real application screenshots

These are actual browser captures of working applications, not generated interface
mockups. Captures use fresh or local test installations. Some screens retain legacy
application labels, and business fixtures are labelled as test/example data.

### The real administrator dashboard in a fresh test installation.

![The real administrator dashboard in a fresh test installation.](docs/screenshots/administration.png)

### Player sign-in, shown in Uzbek.

![Player sign-in, shown in Uzbek.](docs/screenshots/player-signin.png)

### Season administration with the intentional fresh-install pause controls.

![Season administration with the intentional fresh-install pause controls.](docs/screenshots/seasons.png)


## Architecture and source layout

**Stack:** React, TypeScript, Vite, Nakama 3.42.0, PostgreSQL 15 and Docker Compose.

| Path | Purpose |
| --- | --- |
| `client/` | Player web application; English and Uzbek interfaces. |
| `admin/` | Administrator web application. |
| `server/` | Nakama TypeScript runtime, recorded SQL migrations and tests. |
| `docker/` | Service and maintenance-worker definitions. |
| `lib/` | Shared UI and utility code. |
| `install.py` | Verified release download, extraction and instance management. |
| `project.json` | Distribution identity and compatibility identifier. |
| `distribution.json` | Exact release parts, checksums and unpacked size. |

The repository name is the distribution identity. Existing service identifiers and
some UI labels are retained for compatibility; the installer handles them for you.

## Day-to-day operation

```bash
python3 install.py stop
python3 install.py start
python3 install.py status
python3 install.py backup --backup-dir /path/to/private-backups
```

Stopping an instance keeps its data. Restore a completed backup into a **new instance**:

```bash
python3 install.py restore --from-backup /path/to/completed-backup --instance quizup-restored
```

See [OPERATIONS.md](docs/OPERATIONS.md) for upgrades, backups and public-domain setup.
Application upgrades need their versioned migrations; replacing database contents
with the clean starter dataset is not an upgrade procedure.

## Develop and contribute

Start with [DEVELOPMENT.md](docs/DEVELOPMENT.md), use the locked dependencies and run
the relevant tests. Report a bug with the release version, affected screen, steps
to reproduce and a redacted log. Keep credentials and private records out of issues.

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## Current boundaries

- The current UI retains some QuizUp / Beneficial Knowledge labels; QuizUP is the distribution name.
- Provider-backed AI generation and Telegram features require your own configuration.
- Server tests with external database flags are opt-in; a passing unit run does not imply those integrations ran.
- The packaged path is verified on Linux amd64. Other host architectures and Docker Desktop setups need their own verification.
- A working local installation does not configure your public DNS, TLS domain or third-party accounts automatically.

## Licence

Original application code is available under the [MIT licence](LICENSE). Bundled
dependencies, fonts, artwork and third-party learning content retain their own
notices and terms; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and
[CONTENT-NOTICES.md](CONTENT-NOTICES.md).

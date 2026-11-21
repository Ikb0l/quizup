# Operate QuizUP

`install.py start`, `stop` and `status` operate the existing instance. Stopping does
not delete its database volumes. Keep `.local/installations/` and the shared installed
kit available; they identify the instance and its immutable configuration.

## Backup and restore

Run `python3 install.py backup --backup-dir /a/private/backup/location` when you
want a backup. Store application backups privately: they contain your users and
activity. Test restoration to a separately named instance with `install.py restore
--from-backup /path/to/backup --instance quizup-restored` before relying on it.

## Upgrade an existing installation

Read the target release's migration notes, verify a backup, apply its recorded
application migrations and verify the candidate services before routing users to
them. This launcher deliberately does not present reseeding as an upgrade. A
Nakama version rollback requires the matching database and runtime together;
changing only the container image is not a database rollback.

## Expose a public service

Choose your own domain and HTTPS reverse proxy, configure the application's public
origins and any Telegram/OAuth callbacks, then verify login, uploads/media and
WebSocket connections externally. Bind database and internal service ports only
where intended. The bundled localhost defaults are for a private local install.

## Useful diagnostics

Check `install.py status`, Docker service health and the instance's local logs.
Share release versions and redacted errors when requesting support. Real bot
tokens, database URLs containing passwords and private settings files belong only
in your private installation environment.

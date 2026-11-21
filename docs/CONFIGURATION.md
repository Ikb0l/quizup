# Configuration

The installer writes private settings to `.local/installations/<instance>/installation.env`.
Generated values include database passwords, signing keys and the fresh
administrator credentials. `install.py info` shows the file path without printing
its values. Keep the same settings when resuming an existing installation.

Configure only the optional services you intend to use: Telegram bot/webhook and
Mini App URLs, public HTTPS origins, OAuth client settings, and AI/speech-provider
credentials where supported. Core local operation does not need the maintainer's
accounts. A provider-backed feature may remain disabled until configured.

Changing frontend build-time settings requires rebuilding the corresponding web
image. Changing a private environment file does not automatically replace an
already-created container. Use the release's deployment configuration and inspect
the resolved service configuration before applying changes to an existing instance.
Never publish the expanded Compose configuration when it contains secrets.

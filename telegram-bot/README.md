# Beneficial Knowledge Telegram bot

The private chat worker uses Node.js 26 and the built-in fetch API. It handles player commands and inline button taps for @english_quizzy_bot. Existing game events are still sent by the game server. The worker has no broadcast command.

## Local checks

Run `node --test telegram-bot/*.test.mjs` at the repository root. Tests inject a Telegram transport and use temporary state directories. The server suite also covers account verification, language changes and delivery rules. Its optional native cross-client test requires a disposable loopback Nakama instance with the AUTH_RUNTIME variables and AUTH_RUNTIME_HTTP_KEY.

## Deployment

Build the Dockerfile in this directory. Provide TELEGRAM_BOT_TOKEN and NAKAMA_HTTP_KEY via the service environment, attach the container to the private network with the nakama service, and mount a writable, persistent /state volume for the node user. The port is 7350. No incoming HTTP listener or published port is needed. The game server must provide the service-only _telegram_preferences RPC and the player app must recognize the startapp shortcuts.

Run one worker per token. Verify that no other poller or webhook handles the bot before starting. The process checks the bot identity, Mini App, webhook and private RPC before polling. A conflicting webhook or HTTP 409 locks polling. Stop the worker and resolve ownership before removing /state/conflict. The worker stores the last processed update position, marks a command before external delivery and does not replay ambiguous sends. A player can send /start again after an interrupted response. Health checks read /state/heartbeat.

With the same volume, `node configure.mjs snapshot` saves a private copy of the initial profile and avatar once. Use `node configure.mjs apply` to set the approved profile, private commands and default launch button, then `node configure.mjs verify` to read them back. Use `node configure.mjs restore` to restore the snapshot. Existing chat-specific menu overrides and previously sent messages are separate from the global profile.

## Preferences

The private chat sender must match the chat ID. The game service resolves the account through verified identities. Language can be chosen before first launch. A one-hour pause affects Telegram delivery only. The master switch, six categories and quiet hours are shared with the Mini App. Times are displayed in Tashkent time and stored as UTC hours. No scheduled campaigns are created by this worker.

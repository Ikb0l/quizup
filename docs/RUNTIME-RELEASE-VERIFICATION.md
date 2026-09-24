# Runtime release identity

The generic production deployment scripts compute a 16-character SHA-256-derived ID from server sources, migrations, bundling code and the lockfile. They pass it as `BUILD_REVISION` into the generated runtime's `APPLICATION_VERSION`, stage the built bundle under `server/releases/<ID>`, and mount that release directory read-only. An existing release ID with different bundle bytes is rejected.

Before replacing a running Nakama container, the scripts call `server_status` over the local API with the runtime HTTP key and require an exact zero active-match count. Database migrations run before the replacement. After replacement, `health_check` and `server_status` must both return the expected loaded release ID and healthy schema/player status. Client and admin `/health` checks run before the scripts report success. Failed checks leave the deployment failed even if Docker Compose started containers.

The active-match check is a point-in-time gate; traffic must be drained externally before a production replacement to prevent a match starting after the check. Rollback must use a retained release directory and a schema-compatible prior runtime, and needs a staged restore rehearsal. The generic scripts have only static and mocked verifier coverage here; no disposable Docker stack or production rollout was performed.

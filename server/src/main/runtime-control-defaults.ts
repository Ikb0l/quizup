import { RUNTIME_CONTROL_DEFAULT_SQL } from './schema-manifest.generated';

/** Repair absent migration-owned rows without changing existing operator state. */
export function ensureRuntimeControlDefaults(nk: nkruntime.Nakama): void {
  // Execute separately: PostgreSQL prepared statements accept one command.
  RUNTIME_CONTROL_DEFAULT_SQL.split(';').forEach(function(statement) {
    if (statement.trim()) nk.sqlExec(statement);
  });
}

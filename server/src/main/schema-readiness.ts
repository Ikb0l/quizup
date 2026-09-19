import { APPLICATION_VERSION, REQUIRED_MIGRATIONS } from './schema-manifest.generated';
export { APPLICATION_VERSION };

export function assertApplicationSchema(nk: nkruntime.Nakama): void {
  var result = nk.sqlQuery('SELECT name, checksum, status FROM app_schema_migrations ORDER BY name', []);
  var rows = Array.isArray(result) ? result : [];
  var applied: { [name: string]: any } = {};
  for (var i = 0; i < rows.length; i++) applied[rows[i].name] = rows[i];
  for (var m = 0; m < REQUIRED_MIGRATIONS.length; m++) {
    var required = REQUIRED_MIGRATIONS[m];
    var row = applied[required.name];
    if (!row || (row.status !== 'applied' && row.status !== 'baselined') || row.checksum !== required.checksum) {
      throw new Error('Application schema is not ready for this release: ' + required.name + '. Run the versioned migration runner before starting Nakama.');
    }
  }
  for (var r = 0; r < rows.length; r++) {
    if (rows[r].status !== 'applied' && rows[r].status !== 'baselined') {
      throw new Error('Application migration remains unfinished: ' + rows[r].name);
    }
  }
}

export function readSchemaReadiness(nk: nkruntime.Nakama, logger: nkruntime.Logger): boolean {
  try { assertApplicationSchema(nk); return true; }
  catch (error) { logger.warn('Application readiness check failed: ' + error); return false; }
}

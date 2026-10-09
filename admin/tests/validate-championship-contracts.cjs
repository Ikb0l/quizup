// Validate real isolated-database RPC output with the production admin schemas.
const fs = require('node:fs');
const ts = require('typescript');
const fixturePath = process.argv[2];
if (!fixturePath) throw new Error('Pass the disposable-database RPC fixture JSON path.');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const c = require('../src/domains/seasons/championshipContracts.ts');
const schemas = {
  admin_get_season_championship_v1: c.championshipDetailSchema,
  admin_save_season_championship_v1: c.championshipDetailSchema,
  admin_operate_season_championship_v1: c.championshipDetailSchema,
  admin_review_season_championship_candidate_v1: c.championshipDetailSchema,
  admin_check_in_season_championship_v1: c.championshipDetailSchema,
  admin_record_season_championship_fulfillment_v1: c.championshipDetailSchema,
  admin_list_season_championship_candidates_v1: c.championshipCandidatesSchema,
  admin_list_season_championship_fulfillments_v1: c.championshipFulfillmentsSchema,
  admin_list_season_championship_audit_v1: c.championshipAuditSchema,
  list_season_championship_results_v1: c.championshipResultsSchema,
};
const fixtures = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
let checked = 0;
for (const fixture of fixtures) {
  if (!schemas[fixture.endpoint]) continue;
  const result = schemas[fixture.endpoint].safeParse(fixture.response);
  if (!result.success) throw new Error(`${fixture.endpoint} (${fixture.label}): ${result.error.message}`);
  checked++;
  console.log(`PASS ${fixture.endpoint} (${fixture.label})`);
}
if (!checked) throw new Error('No matching real RPC responses were supplied.');
console.log(`${checked} real championship RPC responses accepted by production admin schemas.`);

// Validate genuine disposable-database RPC responses using the production admin schemas.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { z } = require('zod');
const fixturePath = process.argv[2];
if (!fixturePath) throw new Error('Pass the isolated RPC fixture JSON path; no production requests are made.');
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
};
const c = require('../src/domains/seasons/contracts.ts');
const page = (key, schema) => z.object({ [key]: z.array(schema), nextCursor: z.string().nullable() });
const detailEndpoints = ['admin_get_season_v2','admin_save_season_v2','admin_publish_season_v2','admin_season_operation_v2','admin_review_season_case_v2','admin_create_season_case_v2'];
const schemas = Object.fromEntries(detailEndpoints.map(endpoint => [endpoint,c.seasonDetailSchema]));
Object.assign(schemas, {
  admin_list_seasons_v2: c.seasonListSchema,
  admin_validate_season_v2: c.seasonValidationSchema,
  admin_preview_season_v2: c.seasonPreviewSchema,
  admin_list_season_cases_v2: page('cases',c.caseSchema),
  admin_get_season_case_v2: c.caseSchema,
  admin_get_season_job_v2: page('jobs',c.jobSchema),
  admin_list_season_participants_v2: page('participants',c.standingSchema),
  admin_get_season_participant_v2: c.participantDetailSchema,
  admin_list_season_audit_v2: page('audit',c.auditSchema),
  admin_get_season_control_v2: c.seasonControlSchema,
  admin_update_season_control_v2: c.seasonControlSchema,
  admin_list_season_control_audit_v2: c.seasonControlAuditPageSchema,
  admin_preview_season_correction_v2: c.seasonCorrectionPreviewSchema,
  admin_season_dependency_impact_v2: c.seasonDependencyImpactSchema,
});
const fixtures = JSON.parse(fs.readFileSync(path.resolve(fixturePath),'utf8'));
if (!Array.isArray(fixtures) || !fixtures.length) throw new Error('Expected nonempty [{endpoint,label,response}] actual RPC fixtures.');
let failed = false;
let checked = 0;
for (const fixture of fixtures) {
  if (!fixture.endpoint.startsWith('admin_')) continue;
  checked++;
  const schema = schemas[fixture.endpoint];
  if (!schema) throw new Error(`No production schema selected for ${fixture.endpoint}`);
  const result = schema.safeParse(typeof fixture.response === 'string' ? JSON.parse(fixture.response) : fixture.response);
  if (!result.success) { failed = true; console.error(`FAIL ${fixture.endpoint} (${fixture.label || ''}): ${result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`); }
  else console.log(`PASS ${fixture.endpoint} (${fixture.label || ''})`);
}
if (!checked) throw new Error('No actual admin RPC fixture responses were provided.');
if (failed) process.exitCode = 1;
else console.log(`${checked} genuine admin RPC responses accepted by production admin schemas.`);

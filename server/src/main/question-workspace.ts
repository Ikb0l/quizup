import { validateCategoryArtworkId } from './category-images';
import { requireAdminCapability, requireSuperAdmin } from './admin';
import { withAdminMutationAudit } from './admin-mutation-audit';
import { parseJsonb } from '../features/helpers';
import { canonicalQuestionOptions, parseQuestionCorrectIndex, readQuestionPassage, validateQuestionOptions, validateQuestionText, normalizeQuestionSelectionMetadata } from './question-content';
import { readQuestionImage, validateQuestionImage } from './question-images';
import { isValidCategoryFromDb } from './config';
import { refreshQuestionCache } from './match-helpers';
import { questionSelectionReadiness, saveQuestionSelectionPolicy, previewQuestionBankActivation } from './question-selection-admin';

function uuid(value: any): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw new Error('Invalid record ID');
  return value;
}
function requestObject(payload: string): any {
  if (!payload || payload.length > 350000) throw new Error('Request exceeds the workspace size limit');
  var request = JSON.parse(payload);
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('Invalid workspace request');
  return request;
}
function rows(nk: nkruntime.Nakama, sql: string, args: any[]): any[] {
  var result = nk.sqlQuery(sql, args);
  return Array.isArray(result) ? result : [];
}
function jsonResult(result: any[]): any {
  if (!result.length) throw new Error('Record unavailable or changed in another editor. Reload before saving.');
  return parseJsonb(result[0].data, {});
}
function answer(value: any): string { return JSON.stringify({ data: value }); }

export function normalizeAuthoredQuestion(nk: nkruntime.Nakama, logger: nkruntime.Logger, userId: string, raw: any, backupTopics?: any[]): any {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Question must be an object');
  if (typeof raw.importError === 'string' && raw.importError) throw new Error(raw.importError);
  var category = typeof raw.category === 'string' ? raw.category.trim() : '';
  if (!category || (!(backupTopics && backupTopics.some(function(topic: any) { return topic.categoryKey === category; })) && !isValidCategoryFromDb(nk, logger, category, true))) throw new Error('Select an available topic');
  var type = raw.questionType || raw.question_type || 'mcq';
  if (['mcq', 'true_false', 'true_false_not_given', 'heading_match'].indexOf(type) < 0) throw new Error('Invalid question type');
  var difficulty = String(raw.difficulty || 'medium').toLowerCase();
  if (['easy', 'medium', 'hard'].indexOf(difficulty) < 0) throw new Error('Invalid difficulty');
  var text = validateQuestionText(raw.questionText !== undefined ? raw.questionText : raw.question_text);
  var options = raw.options;
  if (typeof options === 'string') { try { options = JSON.parse(options); } catch (_) { throw new Error('Options must be a JSON array'); } }
  options = canonicalQuestionOptions(type, options);
  validateQuestionOptions(options);
  options = options.map(function(value: string) { return value.trim(); });
  var index = parseQuestionCorrectIndex(raw.correctIndex !== undefined ? raw.correctIndex : raw.correct_index);
  if (!Number.isInteger(index) || index < 0 || index >= options.length) throw new Error('Correct answer must reference one of the options (starting at 0)');
  var explanation = typeof raw.explanation === 'string' ? raw.explanation.trim() : '';
  var passage = readQuestionPassage(raw);
  var source = typeof (raw.sourceReference || raw.source_reference) === 'string' ? (raw.sourceReference || raw.source_reference).trim() : '';
  if (text.length > 12000 || passage.length > 60000 || explanation.length > 12000 || source.length > 2000 || options.some(function(v: string) { return v.length > 2000; })) throw new Error('Question text exceeds supported field lengths');
  if (raw.isActive !== undefined && typeof raw.isActive !== 'boolean') throw new Error('Publication state must be true or false');
  return { ...normalizeQuestionSelectionMetadata(raw), category: category, questionType: type, difficulty: difficulty, questionText: text, options: options,
    correctIndex: index, explanation: explanation, passageText: passage, sourceReference: source,
    image: validateQuestionImage(nk, userId, raw.image), isActive: raw.isActive !== false };
}

// A full backup also contains archived and historically invalid questions.
// Preserve their stored values. The publication transaction verifies their derived
// playability independently before admitting any row from the package.
function restoreQuestionRow(nk: nkruntime.Nakama, actor: string, raw: any, topics: any[]): any {
  if (!raw || typeof raw !== 'object' || !topics.some(function(topic) { return topic.categoryKey === raw.category; })
    || typeof raw.questionText !== 'string' || !Object.prototype.hasOwnProperty.call(raw,'options') || !Number.isInteger(raw.correctIndex)
    || (raw.isActive !== null && typeof raw.isActive !== 'boolean') || typeof raw.publiclyExposed !== 'boolean'
    || typeof raw.selectionValid !== 'boolean') throw new Error('Invalid backup question.');
  return {
    sourceId: uuid(raw.id), category: raw.category, questionType: raw.questionType, difficulty: raw.difficulty,
    questionText: raw.questionText, options: raw.options, correctIndex: raw.correctIndex, isActive: raw.isActive,
    passageText: raw.passageText, explanation: raw.explanation, sourceReference: raw.sourceReference,
    familyKey: raw.familyKey, learningObjective: raw.learningObjective, optionOrder: raw.optionOrder,
    image: validateQuestionImage(nk, actor, raw.image), publiclyExposed: raw.publiclyExposed, selectionValid: raw.selectionValid,
  };
}

export function rpcAdminQuestionWorkspace(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var req = requestObject(payload);
  var admin = requireAdminCapability(ctx, nk, logger, 'questions.view');
  var actor = ctx.userId || '';
  if (req.action === 'previewTopicDeletion' || req.action === 'deleteTopicQuestions') {
    requireSuperAdmin(ctx, nk, logger);
    if (typeof req.category !== 'string' || !req.category.trim() || typeof req.includeSubtopics !== 'boolean') throw new Error('Select one topic and its scope');
    if (req.action === 'previewTopicDeletion') {
      return answer(jsonResult(rows(nk, 'SELECT preview_topic_question_deletion($1,$2)::text AS data', [req.category, req.includeSubtopics])));
    }
    if (typeof req.revision !== 'string' || !/^[a-f0-9]{32}$/.test(req.revision) || typeof req.confirmation !== 'string') throw new Error('Review the topic before deleting');
    uuid(req.operationId);
    nk = withAdminMutationAudit(nk, actor, admin.telegramId, 'delete_topic_questions', req);
    var deleted = jsonResult(rows(nk, 'SELECT delete_topic_questions($1,$2,$3,$4,$5)::text AS data',
      [actor, req.category, req.includeSubtopics, req.revision, req.confirmation]));
    // Bank revisions invalidate every runtime's cache. Refresh this instance
    // immediately as well; replaying the same operation is safe.
    deleted.topics.forEach(function(topic: any) { refreshQuestionCache(topic.category, nk, logger); });
    return answer(deleted);
  }
  if (req.action === 'selectionReadiness') return answer(questionSelectionReadiness(nk, logger, req.category));
  if (req.action === 'saveSelectionPolicy') {
    requireAdminCapability(ctx, nk, logger, 'questions.update');
    return answer(saveQuestionSelectionPolicy(withAdminMutationAudit(nk, actor, admin.telegramId, 'question_selection_policy', req), req));
  }
  if (req.action === 'listPage') {
    var draftLimit = Math.max(1, Math.min(100, Math.floor(Number(req.limit) || 50)));
    var draftCursor = req.cursor ? JSON.parse(String(req.cursor)) : null;
    if (draftCursor && (!Array.isArray(draftCursor) || draftCursor.length !== 2 ||
        !Number.isFinite(Date.parse(String(draftCursor[0]))) || typeof draftCursor[1] !== 'string')) throw new Error('Invalid draft cursor');
    var draftRows = rows(nk, `SELECT to_jsonb(d)::text AS data FROM admin_question_drafts d
      WHERE owner_id=$1 AND published_revision IS NULL
        AND ($2::timestamptz IS NULL OR (d.updated_at,d.id) < ($2::timestamptz,$3::uuid))
      ORDER BY d.updated_at DESC,d.id DESC LIMIT $4`,
      [actor, draftCursor ? draftCursor[0] : null, draftCursor ? uuid(draftCursor[1]) : null, draftLimit + 1]);
    var draftItems: any[] = draftRows.slice(0, draftLimit).map(function(row: any) { return parseJsonb(row.data, {}); });
    var lastDraft = draftItems[draftItems.length - 1];
    return answer({ items: draftItems, nextCursor: draftRows.length > draftLimit && lastDraft
      ? JSON.stringify([lastDraft.updated_at, lastDraft.id]) : null });
  }
  if (req.action === 'list') return answer(rows(nk, 'SELECT to_jsonb(d)::text AS data FROM admin_question_drafts d WHERE owner_id=$1 AND published_revision IS NULL ORDER BY updated_at DESC LIMIT 100', [actor]).map(function(row: any) { return parseJsonb(row.data, {}); }));
  if (req.action === 'historyPage') {
    var historyLimit = Math.max(1, Math.min(100, Math.floor(Number(req.limit) || 50)));
    var historyCursor = req.cursor == null ? null : Number(req.cursor);
    if (historyCursor !== null && (!Number.isSafeInteger(historyCursor) || historyCursor < 1)) throw new Error('Invalid revision cursor');
    var historyRows = rows(nk, `SELECT revision,created_at,content::text AS content FROM question_revisions
      WHERE question_id=$1 AND ($2::integer IS NULL OR revision<$2::integer)
      ORDER BY revision DESC LIMIT $3`, [uuid(req.questionId), historyCursor, historyLimit + 1]);
    var historyItems = historyRows.slice(0, historyLimit).map(function(row: any) {
      return { revision: Number(row.revision), createdAt: row.created_at, content: parseJsonb(row.content, {}) };
    });
    var lastRevision = historyItems[historyItems.length - 1];
    return answer({ items: historyItems, nextCursor: historyRows.length > historyLimit && lastRevision
      ? String(lastRevision.revision) : null });
  }
  if (req.action === 'history') {
    return answer(rows(nk, 'SELECT revision,created_at,content::text AS content FROM question_revisions WHERE question_id=$1 ORDER BY revision DESC LIMIT 100', [uuid(req.questionId)]).map(function(row: any) {
      return { revision: Number(row.revision), createdAt: row.created_at, content: parseJsonb(row.content, {}) };
    }));
  }
  if (req.action === 'setPublication') {
    requireAdminCapability(ctx, nk, logger, 'questions.update');
    if (typeof req.isActive !== 'boolean' || !Array.isArray(req.selection) || !req.selection.length || req.selection.length>100) throw new Error('Select 1–100 questions');
    req.selection.forEach(function(item: any) { uuid(item.id); if (!Number.isInteger(item.revision) || item.revision<1) throw new Error('Select the latest question revisions'); });
    nk = withAdminMutationAudit(nk, actor, admin.telegramId, 'set_question_publication', req);
    var result = rows(nk, 'SELECT set_question_publication($1,$2::jsonb,$3) AS count', [actor, JSON.stringify(req.selection), req.isActive]);
    return answer({count: result.length ? Number(result[0].count) : 0});
  }
  var id = uuid(req.id);
  if (req.action === 'get') return answer(jsonResult(rows(nk, 'SELECT to_jsonb(d)::text AS data FROM admin_question_drafts d WHERE id=$1 AND owner_id=$2', [id, actor])));
  var existing = rows(nk, 'SELECT question_id,content::text AS content,revision FROM admin_question_drafts WHERE id=$1 AND owner_id=$2', [id, actor]);
  var questionId = existing.length ? existing[0].question_id : req.questionId;
  requireAdminCapability(ctx, nk, logger, questionId ? 'questions.update' : 'questions.create');
  if (req.action === 'save') {
    if (!req.content || typeof req.content !== 'object' || Array.isArray(req.content) || JSON.stringify(req.content).length > 150000) throw new Error('Invalid draft content');
    if (!Number.isInteger(req.expectedRevision) || req.expectedRevision < 0 || !Number.isInteger(req.baseRevision) || req.baseRevision < 1) throw new Error('Invalid draft revision');
    if (questionId) uuid(questionId);
    if (!existing.length && req.expectedRevision !== 0) throw new Error('Draft no longer exists');
    return answer(jsonResult(rows(nk, `INSERT INTO admin_question_drafts(id,owner_id,question_id,base_revision,content)
      VALUES($1,$2,$3,$4,$5::jsonb) ON CONFLICT(id) DO UPDATE SET content=EXCLUDED.content,base_revision=EXCLUDED.base_revision,
      revision=CASE WHEN admin_question_drafts.revision=$6 THEN admin_question_drafts.revision+1 ELSE admin_question_drafts.revision END,
      published_revision=CASE WHEN admin_question_drafts.revision=$6 THEN NULL ELSE admin_question_drafts.published_revision END,updated_at=now()
      WHERE admin_question_drafts.owner_id=$2 AND (admin_question_drafts.revision=$6 OR
        (admin_question_drafts.revision=$6+1 AND admin_question_drafts.content=EXCLUDED.content AND admin_question_drafts.base_revision=EXCLUDED.base_revision))
      RETURNING to_jsonb(admin_question_drafts)::text AS data`, [id, actor, questionId || null, req.baseRevision, JSON.stringify(req.content), req.expectedRevision])));
  }
  if (req.action === 'discard') {
    var removed = nk.sqlExec('DELETE FROM admin_question_drafts WHERE id=$1 AND owner_id=$2 AND revision=$3', [id, actor, req.expectedRevision]);
    if (Number(removed.rowsAffected) !== 1) throw new Error('Draft changed; reload before discarding');
    return answer({ success: true });
  }
  if (req.action === 'publish') {
    if (!existing.length) throw new Error('Save the draft before publishing');
    var content = normalizeAuthoredQuestion(nk, logger, actor, parseJsonb(existing[0].content, {}));
    nk = withAdminMutationAudit(nk, actor, admin.telegramId, 'publish_question_draft', req);
    var published = jsonResult(rows(nk, 'SELECT publish_question_draft($1,$2,$3,$4::jsonb)::text AS data', [actor, id, req.expectedRevision, JSON.stringify(content)]));
    refreshQuestionCache(content.category, nk, logger);
    return answer(published);
  }
  throw new Error('Unknown question workspace action');
}

export function rpcAdminQuestionImports(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var req = requestObject(payload);
  var admin = requireAdminCapability(ctx, nk, logger, 'questions.import');
  var actor = ctx.userId || '';
  if (req.action === 'listPage') {
    var importLimit = Math.max(1, Math.min(100, Math.floor(Number(req.limit) || 50)));
    var importCursor = req.cursor ? JSON.parse(String(req.cursor)) : null;
    if (importCursor && (!Array.isArray(importCursor) || importCursor.length !== 2 ||
        !Number.isFinite(Date.parse(String(importCursor[0]))) || typeof importCursor[1] !== 'string')) throw new Error('Invalid import cursor');
    var importRows = rows(nk, `SELECT to_jsonb(j)::text AS data FROM admin_question_imports j
      WHERE owner_id=$1 AND ($2::timestamptz IS NULL OR (j.created_at,j.id) < ($2::timestamptz,$3::uuid))
      ORDER BY j.created_at DESC,j.id DESC LIMIT $4`,
      [actor, importCursor ? importCursor[0] : null, importCursor ? uuid(importCursor[1]) : null, importLimit + 1]);
    var importItems: any[] = importRows.slice(0, importLimit).map(function(row: any) { return parseJsonb(row.data, {}); });
    var lastImport = importItems[importItems.length - 1];
    return answer({ items: importItems, nextCursor: importRows.length > importLimit && lastImport
      ? JSON.stringify([lastImport.created_at, lastImport.id]) : null });
  }
  if (req.action === 'list') return answer(rows(nk, 'SELECT to_jsonb(j)::text AS data FROM admin_question_imports j WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 100', [actor]).map(function(row: any) { return parseJsonb(row.data, {}); }));
  var id = uuid(req.id);
  if (req.action === 'create') {
    if (req.metadata && req.metadata.stageOnly !== undefined && typeof req.metadata.stageOnly !== 'boolean') throw new Error('Invalid staged collection setting');
    var fullBackup=req.metadata && req.metadata.packageVersion===3;
    if (fullBackup && (!req.metadata.restoreBackup || req.metadata.stageOnly || !/^[a-f0-9-]{36}$/i.test(req.metadata.packageId || ''))) throw new Error('Invalid backup package.');
    if (typeof req.name !== 'string' || !req.name.trim() || req.name.length > 180 || !Number.isInteger(req.count) || req.count < 1 || req.count > (fullBackup ? 250000 : 5000) || typeof req.sourceHash !== 'string' || !/^[0-9a-f]{64}$/.test(req.sourceHash)) throw new Error('Invalid upload size or manifest');
    if (req.metadata && req.metadata.restoreBackup) {
      requireAdminCapability(ctx, nk, logger, 'categories.manage');
      var manifest = req.metadata.categories;
      if (!Array.isArray(manifest) || manifest.length < 1 || manifest.length > 500) throw new Error('Backup must contain 1–500 topic definitions');
      var keys: {[key: string]: boolean} = {};
      req.metadata.categories = manifest.map(function(topic: any) {
        if (!topic || typeof topic.categoryKey !== 'string' || !/^[a-z0-9_]{1,50}$/.test(topic.categoryKey) || keys[topic.categoryKey]) throw new Error('Invalid or duplicate topic key');
        keys[topic.categoryKey] = true;
        if (typeof topic.name !== 'string' || !topic.name.trim() || topic.name.length > 100) throw new Error('Invalid topic name');
        var parent = topic.parentId ? manifest.filter(function(item: any) { return item.id === topic.parentId; })[0] : null;
        if (topic.parentId && !parent) throw new Error('Backup is missing a parent topic');
        var count = Number(topic.questionsPerMatchOverride || topic.questionsPerMatch || 7);
        var minimum = Number(topic.minQuestionsRequired || 10); var seconds = Number(topic.timePerQuestion || 15);
        if (!Number.isInteger(count) || count<1 || count>1000 || !Number.isInteger(minimum) || minimum<1 || minimum>10000 || !Number.isInteger(seconds) || seconds<5 || seconds>200) throw new Error('Invalid topic match settings');
        if (typeof topic.tournamentOnly!=='boolean' || ['learning','inherit','global','topic'].indexOf(topic.ratingPolicy)<0) throw new Error('BACKUP_REVIEW_REQUIRED');
        return { tournamentOnly:topic.tournamentOnly, ratingPolicy:topic.ratingPolicy, categoryKey: topic.categoryKey, name: topic.name.trim(), description: String(topic.description || '').slice(0,5000),
          artworkId: topic.artworkId ? validateCategoryArtworkId(nk, topic.artworkId) : null,
          icon: String(topic.icon || '').slice(0,50), iconUrl: String(topic.iconUrl || '').slice(0,2000), parentKey: parent ? parent.categoryKey : null,
          isActive: topic.isActive !== false, categoryType: topic.categoryType === 'vocabulary' ? 'vocabulary' : 'normal',
          useGlobalAnswerTime: topic.useGlobalAnswerTime !== false, questionsPerMatch: topic.useGlobalQuestionCount !== false ? null : count, minQuestionsRequired: minimum, timePerQuestion: seconds, displayOrder: Math.max(0,Math.floor(Number(topic.displayOrder)||0)) };
      });
    }
    var result = rows(nk, `INSERT INTO admin_question_imports(id,owner_id,name,source_hash,expected_rows,metadata) VALUES($1,$2,$3,$4,$5,$6::jsonb)
      ON CONFLICT(id) DO UPDATE SET name=admin_question_imports.name WHERE admin_question_imports.owner_id=$2 AND admin_question_imports.source_hash=$4 AND admin_question_imports.expected_rows=$5 AND admin_question_imports.metadata=$6::jsonb
      RETURNING to_jsonb(admin_question_imports)::text AS data`, [id, actor, req.name.trim(), req.sourceHash, req.count, JSON.stringify(req.metadata || {})]);
    return answer(jsonResult(result));
  }
  var job = jsonResult(rows(nk, 'SELECT to_jsonb(j)::text AS data FROM admin_question_imports j WHERE id=$1 AND owner_id=$2', [id, actor]));
  if (!job) throw new Error('Import not found');
  if (req.action === 'get') return answer(job);
  if (req.action === 'reviewBackupSettings') {
    requireAdminCapability(ctx,nk,logger,'categories.manage');
    if (!job.metadata.restoreBackup || job.metadata.packageVersion===3 || ['ready','uploading'].indexOf(job.status)<0
      || typeof req.tournamentOnly!=='boolean' || ['learning','topic','global','inherit'].indexOf(req.ratingPolicy)<0)
      throw new Error('Review the original backup settings.');
    var repaired=rows(nk,`UPDATE admin_question_imports j SET revision=revision+1,updated_at=now(),
      metadata=jsonb_set(metadata,'{categories}',(
        SELECT jsonb_agg(topic || jsonb_build_object('tournamentOnly',coalesce((topic->>'tournamentOnly')::boolean,c.tournament_only,$4),
          'ratingPolicy',coalesce(topic->>'ratingPolicy',c.rating_policy,$5)) ORDER BY ord)
        FROM jsonb_array_elements(j.metadata->'categories') WITH ORDINALITY AS saved(topic,ord)
        LEFT JOIN categories c ON c.category_key=topic->>'categoryKey'))
      WHERE j.id=$1 AND j.owner_id=$2 AND j.revision=$3 AND j.status IN ('ready','uploading')
        AND EXISTS(SELECT 1 FROM jsonb_array_elements(j.metadata->'categories') topic WHERE NOT (topic ?& ARRAY['tournamentOnly','ratingPolicy']))
      RETURNING to_jsonb(j)::text AS data`,[id,actor,req.expectedRevision,req.tournamentOnly,req.ratingPolicy]);
    return answer(jsonResult(repaired));
  }
  if (req.action === 'activationPreview') return answer(previewQuestionBankActivation(nk, logger, id));
  if (req.action === 'activate' || req.action === 'restoreBank') {
    requireAdminCapability(ctx, nk, logger, 'questions.update');
    if (!req.revisions || typeof req.revisions !== 'object' || Array.isArray(req.revisions)) throw new Error('Review the collection before activation');
    // Readiness and revisions are checked under the publication lock. Keep
    // mutable prechecks out of the receipt path so a lost response can replay.
    nk = withAdminMutationAudit(nk, actor, admin.telegramId, 'question_bank_' + req.action, req);
    return answer(jsonResult(rows(nk, 'SELECT activate_question_import($1,$2,$3::jsonb,$4)::text AS data',
      [actor, id, JSON.stringify(req.revisions), req.action === 'restoreBank'])));
  }
  if (req.action === 'rows') {
    var offset = Number.isInteger(req.offset) && req.offset >= 0 ? req.offset : 0;
    return answer(rows(nk, `SELECT row_number,content::text AS content,error FROM admin_question_import_rows WHERE import_id=$1
      AND ($3=false OR error IS NOT NULL) ORDER BY row_number LIMIT 100 OFFSET $2`, [id, offset, req.errorsOnly === true]).map(function(row: any) {
      return { row: Number(row.row_number), content: row.content ? parseJsonb(row.content, {}) : null, error: row.error || null };
    }));
  }
  if (req.action === 'upload') {
    if (!Array.isArray(req.rows) || !req.rows.length || req.rows.length > (job.metadata.packageVersion===3 ? 250 : 50)) throw new Error('The upload batch is too large.');
    if (job.status !== 'uploading' && job.status !== 'ready') throw new Error('This import no longer accepts uploads');
    var entries = req.rows.map(function(item: any) {
      if (!item || !Number.isInteger(item.row)) throw new Error('Source row number required');
      try {
        var content = job.metadata.packageVersion === 3
          ? restoreQuestionRow(nk, actor, item.content, job.metadata.categories)
          : normalizeAuthoredQuestion(nk, logger, actor, item.content, job.metadata.restoreBackup ? job.metadata.categories : undefined);
        return {row:item.row,content:content,error:null};
      }
      catch (error) { return { row: item.row, content: null, error: String(error).slice(0, 1200) }; }
    });
    return answer(jsonResult(rows(nk, 'SELECT append_question_import_rows($1,$2,$3::jsonb)::text AS data', [actor, id, JSON.stringify(entries)])));
  }
  if (req.action === 'cancel') {
    return answer(jsonResult(rows(nk, `UPDATE admin_question_imports SET status='cancelled',revision=revision+1,updated_at=now()
      WHERE id=$1 AND owner_id=$2 AND status IN ('uploading','ready','cancelled') RETURNING to_jsonb(admin_question_imports)::text AS data`, [id, actor])));
  }
  if (req.action === 'publish') {
    if (job.metadata.restoreBackup) requireAdminCapability(ctx, nk, logger, 'categories.manage');
    nk = withAdminMutationAudit(nk, actor, admin.telegramId, 'commit_question_import', req);
    var published = jsonResult(rows(nk, 'SELECT commit_question_import($1,$2,$3,$4)::text AS data', [actor, id, req.expectedRevision, req.allowPartial === true]));
    var categories = rows(nk, "SELECT DISTINCT content->>'category' AS category FROM admin_question_import_rows WHERE import_id=$1 AND error IS NULL", [id]);
    for (var i = 0; i < categories.length; i++) refreshQuestionCache(categories[i].category, nk, logger);
    return answer(published);
  }
  throw new Error('Unknown import action');
}

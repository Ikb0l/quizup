import { getErrorMessage, operatorReason, OperatorFeedback } from '../lib/errors';
import { QuestionWorkspaceNav } from '../domains/questions/QuestionWorkspaceNav';
import { BankActivation } from '../domains/questions/BankActivation';
import { prepareBackupTopics } from '../domains/categories/backupArtwork';
import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { useRBAC } from '../hooks/useRBAC';
import { useCategories } from '../hooks/useCategories';
import { Button, Input, PageHeader, Select } from '../components/ui';
import {
  createImport,
  getImport,
  getImportRows,
  listImportPage,
  cancelImport,
  reviewBackupSettings,
  publishImport,
  uploadImportRows,
  downloadJson,
  type QuestionImport,
} from '../domains/questions/workspaceApi';
import {
  inferMapping,
  IMPORT_FIELDS,
  mapImportRow,
  type FieldMapping,
} from '../domains/questions/importParsing';
import type { ParsedImport } from '../domains/questions/importWorker';
import { prepareQuestionImage } from '../domains/questions/imageProcessing';

export default function QuestionImportsPage() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('job');
  const queryClient = useQueryClient();
  const { categories } = useCategories({includeInactive:true});
  const { can } = useRBAC();
  const [restoreTopics, setRestoreTopics] = useState(false);
  const [legacyVisibility, setLegacyVisibility] = useState('');
  const [legacyRating, setLegacyRating] = useState('learning');
  const [parsed, setParsed] = useState<ParsedImport | null>(null);
  const [fileName, setFileName] = useState('');
  const [mapping, setMapping] = useState<FieldMapping>({});
  const [category, setCategory] = useState('');
  const [answerMode, setAnswerMode] = useState('zero');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [allowPartial, setAllowPartial] = useState(false);
  const [stageOnly, setStageOnly] = useState(false);
  const [page, setPage] = useState<{ jobId: string | null; offset: number }>({ jobId: selected, offset: 0 });
  const offset = page.jobId === selected ? page.offset : 0;
  const worker = useRef<Worker | null>(null);
  const pendingImport = useRef<{ sourceHash: string; id: string } | null>(null);
  const stop = useRef(false);
  const mounted = useRef(true);
  const jobs = useInfiniteQuery({
    queryKey: ['admin', 'questionImports'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => listImportPage(pageParam),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
  const jobRows = jobs.data?.pages.flatMap((page) => page.items) || [];
  const detail = useQuery({
    queryKey: ['admin', 'questionImport', selected],
    queryFn: () => getImport(selected!),
    enabled: !!selected,
    refetchInterval: busy ? 1500 : false,
  });
  const job = detail.data;
  const needsBackupReview = job?.metadata.restoreBackup === true && Array.isArray(job.metadata.categories) &&
    job.metadata.categories.some(topic => typeof topic?.tournamentOnly !== 'boolean' || !topic?.ratingPolicy);
  const records = useQuery({
    queryKey: ['admin', 'questionImportRows', selected, offset, job?.revision],
    queryFn: () => getImportRows(selected!, offset),
    enabled: !!job,
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop.current = true;
      worker.current?.terminate();
    };
  }, []);
  const refresh = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['admin', 'questionImports'],
    });
    await queryClient.invalidateQueries({
      queryKey: ['admin', 'questionImport', selected],
    });
  };
  async function openFile(file: File) {
    setParsed(null);
    setError('');
    setBusy('Reading file…');
    worker.current?.terminate();
    const parser = new Worker(
      new URL('../domains/questions/importWorker.ts', import.meta.url),
      { type: 'module' }
    );
    worker.current = parser;
    parser.onmessage = (
      event: MessageEvent<{ result?: ParsedImport; error?: string }>
    ) => {
      parser.terminate();
      if (!mounted.current || worker.current !== parser) return;
      setBusy('');
      if (event.data.error) {
        setParsed(null);
        setError(event.data.error);
        return;
      }
      const result = event.data.result!;
      if (pendingImport.current?.sourceHash !== result.hash) pendingImport.current = null;
      if (job && job.source_hash !== result.hash) {
        setError(
          'This file does not match the saved upload. Select the original file to resume.'
        );
        return;
      }
      setLegacyVisibility(''); setLegacyRating('learning');
      if (result.packageId) setStageOnly(false);
      setParsed(result);
      setFileName(file.name);
      setRestoreTopics(
        job?.metadata.restoreBackup === true || !!result.categories?.length
      );
      setMapping(
        (job?.metadata.mapping as FieldMapping) || inferMapping(result.rows[0])
      );
      setCategory(String(job?.metadata.category || ''));
      setAnswerMode(String(job?.metadata.answerMode || 'zero'));
    };
    parser.onerror = () => {
      parser.terminate();
      if (!mounted.current || worker.current !== parser) return;
      setBusy('');
      setError('The file could not be read. Check its format and size.');
    };
    parser.postMessage({ file });
  }
  async function upload() {
    if (!parsed) return;
    setError('');
    setBusy('Saving upload…');
    stop.current = false;
    try {
      const topics = parsed.categories?.map(topic => {
        const existing = categories.find(c => c.categoryKey===topic.categoryKey);
        const reviewed = typeof topic.tournamentOnly==='boolean' && typeof topic.ratingPolicy==='string';
        if (!reviewed && restoreTopics && !job && !existing && !legacyVisibility) throw new OperatorFeedback('Choose visibility for missing topics before restoring this older backup.');
        const result = reviewed ? topic : { ...topic,tournamentOnly:typeof topic.tournamentOnly==='boolean' ? topic.tournamentOnly : existing?.tournamentOnly ?? (legacyVisibility==='private'),ratingPolicy:topic.ratingPolicy ?? existing?.ratingPolicy ?? legacyRating };
        const parent = parsed.categories?.find(c => c.id===topic.parentId);
        const existingParent = categories.find(c => c.id===existing?.parentId);
        if (!job && restoreTopics && existing && (existing.tournamentOnly!==result.tournamentOnly || existing.ratingPolicy!==result.ratingPolicy ||
            existing.isActive!==(topic.isActive!==false) || existingParent?.categoryKey!==parent?.categoryKey)) {
          throw new OperatorFeedback('Review the destination settings for '+existing.name+' before restoring. Its visibility, parent, rating policy or active status differs.');
        }
        return result;
      });
      const backupCategories = !job && restoreTopics && topics
        ? await prepareBackupTopics(topics, () => stop.current || !mounted.current, setBusy)
        : [];
      if (!backupCategories) { if (mounted.current) setBusy(''); return; }
      if (!job && !pendingImport.current) pendingImport.current = { sourceHash: parsed.hash, id: crypto.randomUUID() };
      let current: QuestionImport =
        job ||
        (await createImport({
          id: pendingImport.current!.id,
          name: fileName,
          sourceHash: parsed.hash,
          count: parsed.rows.length,
          metadata: {
            mapping,
            category,
            answerMode,
            rowOffset: parsed.rowOffset,
            stageOnly,
            ...(parsed.packageId ? {packageId:parsed.packageId,packageVersion:3} : {}),
            restoreBackup: restoreTopics,
            categories: restoreTopics ? backupCategories : undefined,
          },
        }));
      queryClient.setQueryData(['admin', 'questionImport', current.id], current);
      if (mounted.current) setParams({ job: current.id }, { replace: true });
      // Fully acknowledged rows form a checkpoint; retries submit identical rows.
      for (
        let start = current.received_rows;
        start < parsed.rows.length && !stop.current;

      ) {
        const batch: Array<{ row: number; content: unknown }> = [];
        let bytes = 0;
        while (start < parsed.rows.length && batch.length < (parsed.packageId ? 250 : 25)) {
          const content = parsed.packageId ? { ...parsed.rows[start] } : mapImportRow(
            parsed.rows[start],
            mapping,
            category,
            answerMode
          );
          if (typeof content.image === 'string' && content.image.trim()) {
            const filename = content.image;
            const image = parsed.assets[filename];
            if (!image)
              content.importError = 'Image attachment not found: ' + filename;
            else {
              try {
                const type = /\.png$/i.test(filename)
                  ? 'image/png'
                  : /\.webp$/i.test(filename)
                    ? 'image/webp'
                    : 'image/jpeg';
                const dataUrl = await prepareQuestionImage(
                  new File([image.slice().buffer], filename, { type })
                );
                content.image = { dataUrl, alt: content.imageAlt || '' };
              } catch {
                content.importError =
                  'Image could not be prepared: ' + filename;
              }
            }
          } else if (content.image === '') content.image = null;
          const size = new TextEncoder().encode(JSON.stringify(content)).length;
          if (size > 280000)
            throw new OperatorFeedback(
              `Row ${start + 1 + parsed.rowOffset} is too large. Optimize its image or shorten its passage.`
            );
          if (batch.length && bytes + size > 280000) break;
          batch.push({ row: start + 1, content });
          bytes += size;
          start++;
        }
        if (stop.current) break;
        current = await uploadImportRows(current.id, batch);
        queryClient.setQueryData(
          ['admin', 'questionImport', current.id],
          current
        );
        if (mounted.current)
          setBusy(
            `Validated ${current.received_rows} of ${current.expected_rows}`
          );
      }
      await queryClient.invalidateQueries({
        queryKey: ['admin', 'questionImports'],
      });
    } catch (e) {
      if (mounted.current) setError(getErrorMessage(e, "Change unconfirmed. Refresh the import before trying again."));
    } finally {
      if (mounted.current) setBusy('');
    }
  }
  async function perform(action: () => Promise<unknown>) {
    setError('');
    setBusy('Saving…');
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(getErrorMessage(e, "Change unconfirmed. Refresh the import before trying again."));
    } finally {
      setBusy('');
    }
  }
  async function errorReport() {
    if (!job) return;
    setBusy('Preparing error report…');
    setError('');
    try {
      const all = [];
      for (let page = 0; ; page += 100) {
        const batch = await getImportRows(job.id, page, true);
        all.push(
          ...batch.map((row) => ({
            ...row,
            row: row.row + Number(job.metadata.rowOffset || 0),
          }))
        );
        if (batch.length < 100) break;
      }
      downloadJson('question-import-errors.json', {
        file: job.name,
        errors: all,
      });
    } catch (e) {
      setError(getErrorMessage(e, 'Couldn’t download the error report. Try downloading it again.'));
    } finally {
      setBusy('');
    }
  }
  const step =
    job?.status === 'published'
      ? 4
      : job?.status === 'ready'
        ? 3
        : job
          ? 2
          : parsed
            ? 1
            : 0;
  return (
    <div className="page-shell content-imports">
      <PageHeader
        title="Import questions"
        subtitle="Prepare a collection, review every result, then publish."
        actions={
          <Link className="btn btn-secondary" to="/questions">
            Question library
          </Link>
        }
      />
      <QuestionWorkspaceNav />
      <ol className="workspace-steps" aria-label="Import progress">
        {['Upload', 'Map fields', 'Validate', 'Review', 'Published'].map(
          (name, i) => (
            <li key={name} aria-current={step === i ? 'step' : undefined}>
              <span aria-hidden="true">{step > i ? '✓' : i + 1}</span>{name}
            </li>
          )
        )}
      </ol>
      {(error || detail.error || jobs.error) && (
        <div data-feedback="notice" role="alert" className="workspace-alert">
          {error || (detail.error ? getErrorMessage(detail.error, "Couldn’t load the import. Refresh to try again.") : null) || (jobs.error ? getErrorMessage(jobs.error, "Couldn’t load the import. Refresh to try again.") : null)}
        </div>
      )}
      {job?.status === 'cancelled' ? (
        <section>
          <h2>Import cancelled</h2>
          <p className="text-slate-600 mt-2">
            No questions from this job were published.
          </p>
          <Button
            className="mt-4"
            onClick={() => {
              setParams({});
              setParsed(null);
            }}
          >
            New import
          </Button>
        </section>
      ) : (
        <>
          {(!job || job.status === 'uploading') && (
            <div className="workspace-split">
              <section>
                <label className="content-imports__drop">
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M12 16V3m-5 5 5-5 5 5M4 15v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5" /></svg>
                  <span className="block text-lg font-semibold">
                    {job ? 'Resume this upload' : 'Choose a question file'}
                  </span>
                  <span className="block text-sm text-slate-500 my-3">
                    JSON, CSV, XLSX or ZIP up to 5,000 questions. Full backup ZIP files support up to 250,000 questions.
                  </span>
                  <Input
                    type="file"
                    accept=".json,.csv,.xlsx,.zip"
                    disabled={!!busy}
                    aria-label="Question data file"
                    onChange={(e) => {
                      if (e.target.files?.[0]) void openFile(e.target.files[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
                {parsed && (
                  <div className="workspace-section">
                    <h2>{fileName}</h2>
                    {!parsed.packageId && <label className="my-4 flex gap-2 text-sm"><input type="checkbox" disabled={!!busy || !!job || !!parsed.packageId} checked={job ? job.metadata.stageOnly === true : stageOnly} onChange={e => setStageOnly(e.target.checked)} />Stage as a replacement bank. Questions stay inactive until a separate activation review.</label>}
                    <p className="text-sm text-slate-500 mb-5">
                      {parsed.rows.length} questions ·{' '}
                      {Object.keys(parsed.assets).length} attachments
                    </p>
                    {!parsed.packageId && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
                      <label className="workspace-field">
                        <span>Topic for rows without a category</span>
                        <Select
                          aria-label="Topic for rows without a category"
                          value={category}
                          disabled={!!busy || !!job}
                          onChange={(e) => setCategory(e.target.value)}
                        >
                          <option value="">Use category from each row</option>
                          {categories.map((c) => (
                            <option key={c.id} value={c.categoryKey}>
                              {c.name}
                            </option>
                          ))}
                        </Select>
                      </label>
                      <label className="workspace-field">
                        <span>Correct answer format</span>
                        <Select
                          aria-label="Correct answer format"
                          value={answerMode}
                          disabled={!!busy || !!job}
                          onChange={(e) => setAnswerMode(e.target.value)}
                        >
                          <option value="zero">Index starting at 0</option>
                          <option value="one">Number starting at 1</option>
                          <option value="text">Exact answer text</option>
                        </Select>
                      </label>
                    </div>
                    )}
                    {restoreTopics && !parsed.packageId && parsed.categories?.some(topic => (typeof topic.tournamentOnly!=='boolean' || typeof topic.ratingPolicy!=='string') && !categories.some(c=>c.categoryKey===topic.categoryKey)) && <fieldset>
                      <legend>Older backup settings</legend><p>Choose settings for missing topics. Questions without an exposure record will be treated as previously public.</p>
                      <label>Visibility <select value={legacyVisibility} onChange={e=>setLegacyVisibility(e.target.value)}><option value="">Choose visibility</option><option value="private">Tournament-only</option><option value="public">Ordinary play</option></select></label>
                      <label>Rating policy <select value={legacyRating} onChange={e=>setLegacyRating(e.target.value)}>{['learning','topic','global','inherit'].map(v=><option key={v}>{v}</option>)}</select></label>
                    </fieldset>}
                    {parsed.categories?.length ? (
                      <label className="flex gap-3 items-start text-sm my-5">
                        <input
                          type="checkbox"
                          checked={restoreTopics}
                          disabled={
                            !!busy || !!job || !!parsed.packageId || !can('categories.manage')
                          }
                          onChange={(e) => setRestoreTopics(e.target.checked)}
                        />
                        <span>
                          Restore missing topics from this backup (
                          {parsed.categories.length}). Existing topic settings
                          stay unchanged. New topics and questions publish
                          together.
                        </span>
                      </label>
                    ) : null}
                    {!parsed.packageId && <details>
                      <summary className="font-semibold cursor-pointer mb-4">
                        Column mapping
                      </summary>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
                        {IMPORT_FIELDS.map((field) => (
                          <label key={field} className="workspace-field">
                            <span>{field.replace(/([A-Z])/g, ' $1')}</span>
                            <Select
                              aria-label={'Map ' + field}
                              value={mapping[field] || ''}
                              disabled={!!busy || !!job}
                              onChange={(e) =>
                                setMapping({
                                  ...mapping,
                                  [field]: e.target.value,
                                })
                              }
                            >
                              <option value="">Not supplied</option>
                              {Object.keys(parsed.rows[0]).map((key) => (
                                <option key={key} value={key}>
                                  {key}
                                </option>
                              ))}
                            </Select>
                          </label>
                        ))}
                      </div>
                    </details>}
                    <div className="workspace-actions">
                      <Button
                        disabled={
                          !!busy ||
                          !mapping.questionText ||
                          (restoreTopics && !can('categories.manage'))
                        }
                        onClick={() => void upload()}
                      >
                        {job ? 'Resume validation' : 'Validate collection'}
                      </Button>
                      {busy && (
                        <Button
                          variant="secondary"
                          onClick={() => {
                            stop.current = true;
                            setBusy('Pausing after the current batch…');
                          }}
                        >
                          Pause upload
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </section>
              <aside className="workspace-sticky content-imports__guide text-sm text-slate-600">
                <h2 className="text-base font-semibold text-slate-900 mb-3">
                  Before you publish
                </h2>
                <p className="mb-4">
                  Uploaded rows stay private until you review and publish this
                  collection. You can leave and return to a saved upload.
                </p>
                <p className="mb-4">
                  Use two to six answer options. True/False options must be in
                  True, False order. Add an image description for every picture.
                </p>
                <p>
                  For image bundles, put the data file and JPEG, PNG or WebP
                  files in a ZIP. Map the image column to its exact filename and
                  imageAlt to its description.
                </p>
                <Button
                  variant="secondary"
                  className="mt-5"
                  onClick={() =>
                    downloadJson('question-template.json', [
                      {
                        questionText:
                          'Which planet is known as the Red Planet?',
                        category: '',
                        difficulty: 'easy',
                        questionType: 'mcq',
                        options: ['Mars', 'Venus', 'Jupiter', 'Mercury'],
                        correctIndex: 0,
                        explanation:
                          'Iron minerals on its surface give Mars a reddish appearance.',
                        sourceReference: '',
                        image: null,
                      },
                    ])
                  }
                >
                  Download template
                </Button>
              </aside>
            </div>
          )}
          {job && needsBackupReview && ['ready','uploading'].includes(job.status) && <section className="workspace-section">
            <h2>Review older backup settings</h2><p>Existing topics keep their settings. Choose visibility and rating for missing topics. Previously unknown exposure is treated as public.</p>
            <label>Visibility <select value={legacyVisibility} onChange={e=>setLegacyVisibility(e.target.value)}><option value="">Choose visibility</option><option value="private">Tournament-only</option><option value="public">Ordinary play</option></select></label>
            <label>Rating policy <select value={legacyRating} onChange={e=>setLegacyRating(e.target.value)}>{['learning','topic','global','inherit'].map(v=><option key={v}>{v}</option>)}</select></label>
            <Button disabled={!!busy || !legacyVisibility || !can('categories.manage')} onClick={()=>void perform(()=>reviewBackupSettings(job,legacyVisibility==='private',legacyRating))}>Confirm settings</Button>
          </section>}
          {job?.status === 'published' && job.metadata.stageOnly === true && <BankActivation id={job.id} canUpdate={can('questions.update')} />}
          {job && (
            <section className="workspace-section">
              <div className="flex flex-wrap justify-between gap-4">
                <div>
                  <h2>{job.name}</h2>
                  <p className="text-sm text-slate-600">
                    {job.received_rows} / {job.expected_rows} processed ·{' '}
                    {job.valid_rows} valid · {job.invalid_rows} need attention
                  </p>
                </div>
                <span className="badge badge-info">{job.status}</span>
              </div>
              <div className="content-imports__summary" aria-label="Import validation summary">
                <div><strong>{job.valid_rows.toLocaleString()}</strong><span>Valid questions</span></div>
                <div className={job.invalid_rows ? 'has-issues' : undefined}><strong>{job.invalid_rows.toLocaleString()}</strong><span>Need attention</span></div>
                <div><strong>{job.received_rows.toLocaleString()} / {job.expected_rows.toLocaleString()}</strong><span>Rows processed</span></div>
              </div>
              {job.status === 'uploading' && <progress className="my-4 h-2 w-full accent-primary-600" aria-label="Questions validated" max={job.expected_rows} value={job.received_rows} />}
              {job.status === 'published' ? (
                <div className="mt-5 text-emerald-800">
                  Published {job.imported_rows} questions. {job.skipped_rows}{' '}
                  existing duplicates were kept unchanged.{' '}
                  <Link className="underline" to="/questions">
                    Open library
                  </Link>
                </div>
              ) : (
                <div className="workspace-actions">
                  {job.invalid_rows > 0 && (
                    <Button
                      variant="secondary"
                      disabled={!!busy}
                      onClick={() => void errorReport()}
                    >
                      Download all errors
                    </Button>
                  )}
                  {job.status === 'ready' && (
                    <>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          disabled={job.metadata.packageVersion===3} checked={job.metadata.packageVersion!==3 && allowPartial}
                          onChange={(e) => setAllowPartial(e.target.checked)}
                        />
                        Publish only valid rows if errors remain
                      </label>
                      <Button
                        disabled={
                          !!busy ||
                          needsBackupReview || !job.valid_rows ||
                          ((job.metadata.packageVersion===3 || !allowPartial) && job.invalid_rows > 0)
                        }
                        onClick={() =>
                          void perform(() => publishImport(job, job.metadata.packageVersion!==3 && allowPartial))
                        }
                      >
                        {job.metadata.stageOnly ? 'Stage' : 'Publish'} {job.valid_rows} questions
                      </Button>
                    </>
                  )}
                  <Button
                    variant="secondary"
                    disabled={!!busy}
                    onClick={() => void perform(() => cancelImport(job.id))}
                  >
                    Cancel import
                  </Button>
                </div>
              )}
              <div className="workspace-table-wrap mt-4">
                <table className="workspace-table">
                  <thead>
                    <tr>
                      <th>Source row</th>
                      <th>Question</th>
                      <th>Topic</th>
                      <th>Validation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.data?.map((row) => (
                      <tr key={row.row} data-invalid={!!row.error}>
                        <td>{row.row + Number(job.metadata.rowOffset || 0)}</td>
                        <td>{String(row.content?.questionText || '—')}</td>
                        <td>{String(row.content?.category || '—')}</td>
                        <td
                          className={
                            row.error ? 'text-red-700' : 'text-emerald-700'
                          }
                        >
                          {row.error ? operatorReason(row.error, 'Check the question, answers and topic in this row.') : 'Ready'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="workspace-actions">
                <Button
                  variant="secondary"
                  disabled={offset === 0}
                  onClick={() => setPage({ jobId: selected, offset: Math.max(0, offset - 100) })}
                >
                  Previous
                </Button>
                <span className="text-sm">
                  {job.received_rows === 0 ? 'Rows 0–0' : `Rows ${offset + 1}–${Math.min(offset + 100, job.received_rows)}`}
                </span>
                <Button
                  variant="secondary"
                  disabled={offset + 100 >= job.received_rows}
                  onClick={() => setPage({ jobId: selected, offset: offset + 100 })}
                >
                  Next
                </Button>
              </div>
            </section>
          )}
        </>
      )}
      {busy && (
        <p
          role="status"
          aria-live="polite"
          className="text-sm font-medium text-primary-700"
        >
          {busy}
        </p>
      )}
      {!selected && !!jobRows.length && (
        <section className="workspace-section">
          <h2>Recent imports</h2>
          <div className="workspace-table-wrap">
            <table className="workspace-table">
              <thead>
                <tr>
                  <th>Collection</th>
                  <th>Status</th>
                  <th>Questions</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {jobRows.map((item) => (
                  <tr key={item.id}>
                    <td>{item.name}</td>
                    <td>{item.status}</td>
                    <td>
                      {item.received_rows} / {item.expected_rows}
                    </td>
                    <td>
                      <Link
                        className="text-primary-700 font-semibold"
                        to={'?job=' + item.id}
                      >
                        Open import →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {jobs.hasNextPage && <Button variant="secondary" disabled={jobs.isFetchingNextPage}
            onClick={() => void jobs.fetchNextPage()}>
            {jobs.isFetchingNextPage ? 'Loading…' : 'Load more imports'}
          </Button>}
        </section>
      )}
    </div>
  );
}

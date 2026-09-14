# Question quality audit — 2026-09-13

## Scope and result

This pass audited a **content-only export of the existing restored local database**, not a fresh production export. It contained 27,520 questions and 62 category records. The default active-only audit covered **26,170 questions**, excluding 1,350 inactive rows. The checked-in IELTS seed corpus was audited separately: **1,119 questions in 150 JSON files**. These are different corpora; the active database snapshot contains MCQ and true/false questions, with no IELTS reading types.

The automated checks found **25 active questions with identical visible answer options** and **3 conflicting-answer groups affecting 6 more rows**. All 31 were checked against the raw exported content: these are exact text cases, not capitalization or punctuation lookalikes. Full question content stays in ignored `logs/`; the tracked [results summary](question-quality-audit-results.json) records counts, inventory, IDs of the 31 findings, the editorial sample and proposed pool sizes.

The audit does **not** establish that every answer or explanation is factually correct. It checks structure, specific ambiguity signals, repetitions, reference presence and inventory. A bounded editorial review covered 24 active database questions, all 3 conflicting groups, both authoring-note explanations, and one 8-question IELTS heading set.

## Automated findings

| Finding in active database snapshot | Count | Interpretation |
| --- | ---: | --- |
| Invalid question structure, difficulty, type or answer index | 0 | Existing rows satisfy those checks. |
| Identical visible answer options | 25 rows | Some repeat the correct option, so a player can choose correct text and be scored wrong. Others repeat distractors. |
| Conflicting answers for the same prompt, language, passage and option set | 3 groups / 6 rows | Quarantine for editorial resolution; do not assume either stored index is authoritative. |
| Same-answer duplicate candidates | 2,169 groups / 4,745 rows | Includes repeats across categories. Source and explanation can differ. |
| Placeholder explanations | 13,587 rows (51.9%) | Mostly literal `no explanation`; non-empty text is not adequate explanation coverage. |
| Unresolved authoring notes in explanations | 2 rows | Both were inspected manually. |
| Active questions in an inactive category | 300 rows | All belong to `page140`; this is an inventory warning, not evidence that users can access the category. |
| Empty explanation or reference fields | 0 | A presence-only check hides the placeholder problem. |

References also need editorial improvement: 13,526 active rows have only a `Word #N` label. Many others name a broad grammar topic or an unspecific textbook. Presence is not proof of provenance or support for the selected answer.

Duplicate detection preserves case, punctuation, Unicode forms, language and passage context while normalizing whitespace and option ordering. It compares the selected **answer text**, so shuffling choices does not create false answer conflicts. Case/compatibility lookalikes such as `Polish` and `polish` generate review warnings, not invalid-option errors. Semantic paraphrases and different distractor sets are outside the exact-duplicate detector.

## Reusable commands

Run from the workspace root:

```sh
# Checked-in seeds; reads JSON, prints Markdown, never runs a seeder.
node scripts/audit-questions.mjs

# Content-only local export; full findings contain affected IDs.
node scripts/audit-questions.mjs logs/question-bank-2026-09-13.json --format json

# Nonzero status when errors exist. Editorial warnings alone do not fail strict mode.
node scripts/audit-questions.mjs logs/question-bank-2026-09-13.json --strict

# Reviewable proposal only: no database connection, SQL or automatic writes.
node scripts/audit-questions.mjs logs/question-bank-2026-09-13.json --plan

node --test server/tests/content/question-audit.test.js
```

Input accepts a JSON array, `{ "questions": [...] }`, or a directory of JSON files. Snake-case database and camelCase admin fields are supported. An optional `categories` array accepts database `category_key` values for existence/inventory checks. IELTS seed category inference deliberately matches the existing seeder's first-row-per-file behavior and flags rows it would miscategorize. Use `--include-inactive` to inspect inactive content as well. The tool has no database dependency; all output goes to stdout. CLI status is 0 for a completed audit, 1 for `--strict` findings, and 2 for invalid input/options.

The existing general seeder is **not** an audit command: it currently deletes questions and has an empty category list. It was not run.

## Cleanup proposal and completed local beta rehearsal

The deterministic full proposal in `logs/question-remediation-plan-2026-09-13.json` contains **31 editorial quarantines plus 1,913 within-category duplicate deactivations**. It would leave 24,226 active rows. It deletes no records or history and does not merge separate categories.

For duplicates, the retained row is chosen by a non-placeholder explanation without recognized authoring notes, then usage (`times_shown`), then stable ID. Every proposed row and retained row carries a SHA-256 fingerprint of **all exported fields**. A separate applying caller must check these fingerprints against the same export column set within its write transaction; a stale plan must abort. Rows with identical choices/answer but different difficulty labels are explicitly flagged: **72 actions require difficulty review**. The audit tool only produces the proposal.

The cleanup was successfully rehearsed in the **isolated local beta database on port 5443**. It soft-deactivated **1,841 exact duplicates and 32 quarantined questions**, including the additional manually confirmed ambiguous conjunction question (`0108c38d-0610-4732-8e1f-bedd56d441ef`). **1,873 rows were deactivated; all 27,520 question rows were preserved; 24,297 remain active.** All target and retained-row fingerprints were checked under transaction row locks. The 72 difficulty-label cases remain unchanged for editorial review, and every previously populated category retains at least 160 active questions. **Production data was not changed.**

The post-cleanup audit reports **0 structural errors**. This does not certify factual answer correctness or complete the editorial backlog: **13,470 placeholder explanations**, **1,441 remaining duplicate-candidate rows** (including cross-category repeats and deferred cases), and **300 active rows in an inactive category** remain. Evidence is recorded in `logs/beta-question-cleanup-result.json`, the applied selection in `logs/beta-question-cleanup-plan.json`, before-images in `logs/beta-question-cleanup-before.json`, the post-change export in `logs/beta-question-bank-after.json`, and the post-change audit in `logs/beta-question-audit-after.json`.

## Answer-review findings and proposed corrections

- **`39b8c51f-fa75-4c04-97c7-7bd36559fb66` / `5c6f839b-25fd-4d63-a658-9b367ae09441`:** the same Uzbek prompt selects `Treaty` in one row and `Contract` in the other. Add a concrete context before republishing; for example, ask explicitly about an agreement between countries for `Treaty`. The current generic translation prompt does not establish which sense is intended. [Cambridge's treaty definition](https://dictionary.cambridge.org/dictionary/english/treaty) supports that contextual distinction. A bilingual editor should verify the rewritten Uzbek text.
- **`6f1ece28-fb1e-4c62-b50c-6f60bee0fcb4` / `84efaa03-6b1a-4efa-bf6b-d95f7cf5e20c`:** `exonerated of` and `exonerated from` are both attested, including `from` with charges. Quarantine both versions and replace the competing valid preposition with an unambiguously invalid distractor. Changing every index to `of` would preserve the underlying ambiguity. [Cambridge: exonerate](https://dictionary.cambridge.org/dictionary/english/exonerate), [Cambridge: exonerate someone from something](https://dictionary.cambridge.org/dictionary/english/exonerate-from?topic=innocent).
- **`d6f649dc-0470-45b2-a0bb-f41b9774bccf` / `d7b4f696-24d8-4244-9e02-9344e8d040c1`:** the clouds/rain prompt selects `must` in one version and `is going to` in another; one explanation contains abandoned drafting text. Rewrite the learning objective to explicitly ask for a prediction based on present evidence, keep `is going to`, and provide a clean explanation. If this remains a modal-verbs question, create a different stem with clear modal meaning instead. [Cambridge: be going to](https://dictionary.cambridge.org/uk/grammar/british-grammar/future-going-to).
- **`0108c38d-0610-4732-8e1f-bedd56d441ef`:** both `Despite` and `In spite of` fit the noun phrase in the high-price/book sentence. Its explanation is an unresolved instruction to rewrite the question. Quarantine it; a possible rewrite retains `Despite`, replaces `In spite of` with `Because`, and explains the required noun-phrase structure. [Cambridge: in spite of and despite](https://dictionary.cambridge.org/grammar/british-grammar/in-spite-of-and-despite).
- **`022fdc49-6bf3-40c8-8893-6a16b13f5555`:** the `as if he ___ the boss` question requires `were` but does not specify an unreal situation or formal register. Add an explicit formal/unreal instruction before grading one form as uniquely correct; real or possible readings can use other tense forms. [Cambridge: as if/as though](https://dictionary.cambridge.org/us/grammar/british-grammar/as-if-and-as-though).
- **`066adb0a-9109-43c9-b18e-2aea12b97817`:** `spilt`, `spilled`, and `both spilt and spilled` are all offered. The stored combined answer reflects the accepted variants, but the prompt asks for a past form, which the individual choices also supply. Rewrite it as “Which option lists both accepted past-simple forms of ‘spill’?” so the combined option is uniquely responsive. [Cambridge: spill](https://dictionary.cambridge.org/dictionary/english/spill).

These are proposed editorial rewrites, not automatically published replacements. Each should receive final subject/bilingual review and an exact supporting reference before reactivation.

## Stratified editorial sample

Selection was deterministic: the lowest lexical active question ID in each of three difficulty bands for `tenses`, `prepositions`, `modal_verbs`, `relative`, `conditionals`, and `irregularverbs` (18 rows), plus one medium row each from `elspage10`, `elspage100`, `elspage240`, `page10`, `page110`, and `page160` (6 rows). This is a small desk review across 12 categories, not a statistically representative estimate or teacher-certified answer audit. Full IDs and observations are in the tracked results summary; original rows remain in `logs/question-editorial-sample-2026-09-13.json`.

| Stratum | Easy observation | Medium observation | Hard observation |
| --- | --- | --- | --- |
| Tenses | Past-simple answer fits the explicit past time. | Present-perfect-continuous is the expected textbook reading; tighten context to exclude other grammatical causal readings. | Since/start answer is consistent on desk review. |
| Prepositions | `on foot` is consistent. | `by`/`next to` equivalence is consistent. | `on behalf of` is consistent; difficulty needs calibration. |
| Modal verbs | Expected permission rule is consistent; include “when asking permission” in the stem. | `had to` matches past obligation. | `would sooner` matches preference. |
| Relative clauses | Person/`who` is consistent. | Restriction on `that` in non-defining clauses is consistent. | Basic possessive `whose` looks mislabeled hard; validate with actual learners. |
| Conditionals | Narrow the if/when claim to factual zero-conditionals; avoid universal interchangeability wording. | `as if` stem lacks context/register; see proposed rewrite above. | Inverted `Were he to…` is consistent. |
| Irregular verbs | `set` is consistent. | `meant` is consistent. | Spill variants need an “all accepted forms” prompt. |

All six vocabulary sample rows have placeholder explanations. One (`elspage240`, `00b0dbb0-f0b1-4731-937f-9f15493c4f47`) repeats the `Incite` distractor and is already among the 25 structural findings. Translation accuracy across the vocabulary bank remains unverified; these rows need a bilingual source review and useful example sentences. The permission wording recommendation follows [Cambridge's permission comparison](https://dictionary.cambridge.org/us/grammar/british-grammar/can-could), and the zero-conditional wording follows [British Council's if/when explanation](https://learnenglish.britishcouncil.org/free-resources/grammar/b1-b2/conditionals-zero-first-second).

## Difficulty and topic inventory

The active snapshot is labeled **5,133 easy / 16,716 medium / 4,321 hard**. **38 populated categories contain only medium-labeled questions.** Most grammar categories have all three labels, but labels alone do not establish balanced difficulty. Do not relabel arbitrary thirds to manufacture a balanced chart: inspect the learning objective and then use enough real-user answers to calibrate accuracy and response time.

Three active category records have no questions directly assigned: `els`, `grammar`, and `vocabularylevelthree`. Their names suggest parent containers; confirm category hierarchy before treating them as empty playable pools. The export intentionally omits hierarchy fields. The full proposal simulation leaves every previously populated category with at least 160 active questions. That inventory check is not a guarantee of eligibility for every language/type/difficulty filter.

For beta selection, start with a few inspected grammar topics rather than making the placeholder-heavy vocabulary packs the learning-quality showcase. Keep the user-facing expectations honest: useful feedback and unambiguous scoring should be reviewed before broad content expansion. Existing `times_shown`/`times_correct` may include synthetic runs and do not establish actual learner difficulty.

## Separate IELTS seed findings

| Signal | Count |
| --- | ---: |
| Total | 1,119 |
| Hard / medium / easy labels | 994 / 125 / 0 |
| Missing explanation | 930 |
| Instruction-only explanation candidates | 182 |
| Different heading prompts sharing a short excerpt | 186 |
| Row category differs from first-row file category used by seeder | 186 |
| Malformed structure or mapped boolean answer conflict | 0 |

The eight heading questions in `server/seeds/ielts-cambridge_ielts_10_academic_test_1-ielts_heading_match.json` were inspected. All have the identical 448-character excerpt from the opening of paragraph A, including the questions asking for B, C, D, E, G, H and I. These seven prompts therefore lack their requested paragraph. The first excerpt also covers only part of A. The importer chooses a short keyword excerpt from the entire passage; paragraph labels do not reliably retrieve a paragraph. Preserve the complete relevant paragraph or sufficient passage context before any future import.

The IELTS seeder chooses TFNG versus YN/NG from the first row of each file. Mixed files miscategorize 186 rows. The audit follows that behavior for inventory and exposes the mismatch; it does not rewrite files or execute the seeder. Boolean answer metadata is internally consistent in the seeds, but original letter/roman-numeral option mappings and factual support were not independently verified. Keep this seed corpus out of beta until its passages, explanations, category mapping, and original answer keys are reviewed.

## Verification

`node --test server/tests/content/question-audit.test.js`: **14 passed, 0 failed**. Coverage includes malformed structures/indices, camelCase exports, option ordering, passage/language-safe grouping, capitalization distinctions, placeholder explanations, inactive inventory, boolean metadata conflicts, IELTS category inference, deterministic CLI exit codes, immutable input, proposal scope, keeper selection and fingerprint changes. The restored snapshot and seeds were run through the tool independently; the isolated beta database was exported and audited again after the completed cleanup rehearsal. No source corpus, runtime validator or production database was modified by this workstream.

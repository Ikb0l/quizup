# Author A review

Authored directly in Uzbek Latin without online question banks, external generation APIs, wording templates, or live import. Only A source files and this review were edited.

## Final A inventory

- Exactly 500 questions: 400 MCQ and 100 true/false.
- True/false: 50 true and 50 false.
- Five files, exactly 100 rows each (80 MCQ and 20 true/false).
- 100 scenario families. MCQs within each family vary among unit price, total payment, comparison, remaining money, or allocated share.
- Maximum prompt: 131 characters / 25 words. Maximum option: 14 characters / 4 words.
- 500 unique numeric-normalized A stems; maximum repetition 1; none shared with the prior bank.

## Verification

Every A row was locally evaluated with exact `Fraction` arithmetic using its proof expression. Printed MCQ labels were parsed and checked against the result; four numeric options were distinct. For every true/false row, the final numeric quantity in the displayed statement was independently extracted and checked against both the metadata claim and calculated truth.

The root compiler and separate token/stack verifier also passed all 1,000 combined questions after A's final wording fixes:

- `python3 scripts/build-math-everyday-uz.py --partial`
- `python3 scripts/verify-math-everyday-uz.py --partial`

The combined check reported 800 MCQ / 200 true/false, 200 correct answers at each MCQ position, 100 true / 100 false, 1,000 unique numeric stems, and zero stems shared with the prior bank. This is a wording-diversity measure, not a claim of 1,000 different mathematical concepts.

Root and Author B review corrections applied: explicit equal sharing, equal installment payments, natural monthly-payment wording, clear washing-machine references, digit-form TF month claim, correct `cho‘ntak` spelling, and avoiding an unstated home-drink cost. Cheapest-deal proofs include both alternatives with the root-approved `min`/`max` wrappers. All installment scenarios explicitly say `foizsiz`. Currency rates are supplied in each question.

## Independent B cross-review

Read all 500 B records for displayed-answer semantics, natural language, and explicit assumptions. No arithmetic or answer-key discrepancy was found. B files were not edited. These concrete editorial items were sent to root for correction:

| Source | Finding | Suggested correction |
| --- | --- | --- |
| b-02.txt:80 | `7 mehmon mehmon qilindi` repeats the noun awkwardly. | `18 bo‘lak pirogdan 7 mehmonning har biriga 2 tadan berildi. Qancha bo‘lak qoldi?` |
| b-03.txt:74 | `Suv idishi 60 litr, uning uchdan biri bor` blurs capacity and current contents. | `60 litrli suv idishi uchdan birigacha to‘la. 15 litr qo‘shilsa, idishda qancha bo‘ladi?` |
| b-03.txt:118 | An app cannot be deleted from empty memory. | `Xotirada 800 MB bo‘sh joy bor. 200 MB ilova o‘chirilib, 300 MB fayl yozilsa, 700 MB bo‘sh qoladi.` |
| b-05.txt:72–75,130 | Five unnamed-number equations lack an everyday scenario. | Retain calculations in practical contexts such as bundles, shared costs, or game scores. |
| b-01.txt:116 | Direct out-and-back distance assertion closely rephrases an old-bank question. | Add a purposeful extra step, e.g. another stop or a distance already traveled. |
| b-03.txt:93 | A start time plus whole hours closely rephrases the old lesson-duration stem. | Include an explicit pause or a second activity. |
| b-04.txt:72 | Direct multiplication of three box dimensions is very close to the old box-volume stem. | Ask about remaining space after a known amount is added. |

Root already noted B spelling/style edits for `32 yozuvli ro‘yxat`, `80 foizini tashkil etadi`, and `Ikki ulanishning har birida`; these were not duplicated as new findings.

## Limits

The target of solving questions in about 30 seconds is an editorial assessment, not a measured player result. Some arithmetic operations necessarily recur; numeric stem uniqueness does not detect every semantic similarity. No UI, timing behavior, or active question bank was changed by Author A.

## Root editorial decisions after cross-review

Root accepted the three concrete B grammar corrections and the three old-stem similarity flags. Planned revisions add a second step: b-01.txt:116 subtracts an already-walked 4 km; b-03.txt:93 adds a 15-minute report delay; b-04.txt:72 asks for remaining box volume after 250 cm³ of foam. Root will apply these changes and rerun exact verification.

Root retained the five inverse-number puzzles in b-05.txt:72–75,130 because the user's broader request explicitly includes missing-number, quick-arithmetic, and puzzle questions. That small group is appropriate to the authorized variety; the initial everyday-context observation does not leave a required correction outstanding.

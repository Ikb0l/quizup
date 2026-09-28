# Quiz Up: 1,000 additional Uzbek maths questions

Published to the standalone Quiz Up maths category. Matematika now contains 2,000 active questions: the previous 1,000 and this new 1,000. The addition contains 800 four-option MCQs and 200 true/false questions (100 true, 100 false). Across the full active bank there are 1,300 MCQs and 700 true/false questions.

The questions were authored directly in Uzbek Latin, without importing an online question bank or calling a text-generation API. Two authors wrote 500 questions each and independently reviewed the other author's 500. Source TXT files and their editorial reports are included. Questions cover short everyday calculations, shopping, bills, discounts, budgets, time, measurements, recipes, ratios, averages, missing results and small counting puzzles. Distractors use comparable numerical labels and the same unit within a question.

## Files

- `questions.json`: the 1,000 new questions, answer indices, explanations, editorial tags and calculation proofs. True/false uses canonical `True`/`False` internally; the Uzbek app displays `To‘g‘ri`/`Noto‘g‘ri`.
- `questions-review.csv`: UTF-8 with BOM, human-readable choices and answer key. True/false choices are translated for review.
- `a-*.txt`, `b-*.txt`: directly authored source questions. Correct MCQ option is first in source; the compiler distributes its final position equally across A/B/C/D.
- `a-review.md`, `b-review.md`: author and cross-review notes.
- `root-review.md`: final editorial decisions, applied corrections and verification results.
- `previous-bank-audit.md` and `.json`: audit of the previous 1,000 active maths questions.
- `verification-report.json`: independent exact-arithmetic, printed-answer, structure and repetition checks.
- `question-audit.json`: the project's strict question-file audit.
- `publication-verification.json`: read-back comparison with the live database and service checks.

## Verified results

All 1,000 new answers were independently recalculated with an exact-fraction token/stack evaluator, separate from the authoring compiler's AST evaluator. Every MCQ has four numerically different options and exactly one correct answer. The verifier extracts the actual printed claim in each true/false statement. Correct MCQ positions are 200 each; true/false answers are balanced 100/100. The longest question is 133 characters; the longest option is 14 characters.

The new pack contains 1000 numerical wording patterns after numbers are removed, each appearing once, and none identical to the old bank's patterns. This measures wording variety, not 1,000 different mathematical concepts. The ~30-second target is editorial; no player timing study has been performed.

The previous bank's 1,000 full prompts had no exact duplicates, but collapsed to 199 numerical wording patterns across 100 scenario families. All old answers passed arithmetic verification; the audit also records detached Uzbek suffixes and weak difficulty labels. Previous questions are preserved. This addition does not change the app, timers, scoring or category settings.

The runtime currently samples up to 1,000 random active questions into its category cache. All 2,000 are eligible when that cache refreshes; the current selector does not guarantee a different exercise style on every round.

The live read-back verified 1,000 new rows against this pack and preserved the previous 1,000 active maths rows. Other subject counts and category settings matched their snapshot, and 41 running containers retained their identities and start times. A full database backup and a scoped rollback script were retained on the VPS. The import passed a transaction rollback rehearsal and a second execution inserted zero duplicate rows.

Pack SHA-256: `e73d305ad9701cbbd5c729b55c1c41cb0b5f2c338e214d764873387abe0123fc`.

## Editorial topics

| Topic | New questions |
|---|---:|
| xarid | 50 |
| hisob | 50 |
| aksiya | 65 |
| narx | 35 |
| to‘lov | 50 |
| ish_haqi | 50 |
| jamg‘arma | 20 |
| byudjet | 45 |
| obuna | 35 |
| bozor | 50 |
| valyuta | 50 |
| yonilg‘i | 10 |
| taksi | 10 |
| avtoturargoh | 10 |
| yo‘l va tezlik | 19 |
| kelish vaqti | 14 |
| taqvim | 11 |
| jadval | 10 |
| yo‘l rejasi | 10 |
| transport sig‘imi | 6 |
| retsept | 30 |
| porsiya | 15 |
| pishirish | 15 |
| mahsulot massasi | 10 |
| suyuqlik | 10 |
| oshxona rejalari | 5 |
| oshxona jihozlari | 10 |
| oshxona hisobi | 5 |
| suv hisoblagichi | 10 |
| elektr hisoblagichi | 5 |
| elektr hisobi | 5 |
| gaz hisoblagichi | 5 |
| gaz hisobi | 4 |
| mobil internet | 10 |
| fayl xotirasi | 10 |
| batareya | 15 |
| suv sarfi | 10 |
| foydalanish o‘rtachasi | 5 |
| qo‘ng‘iroq paketi | 5 |
| ekran vaqti | 5 |
| internet rejasi | 5 |
| zaxira nusxasi | 6 |
| xona yuzasi | 5 |
| kafel | 5 |
| gilam o‘lchovi | 5 |
| devor yuzasi | 5 |
| javon va mebel | 5 |
| mebel joylashuvi | 5 |
| arqon va lenta | 5 |
| parda va mato | 5 |
| rom va chetlar | 5 |
| hovli va yo‘lak | 5 |
| uy buyumlari massasi | 5 |
| jo‘natma massasi | 5 |
| idish sig‘imi | 5 |
| hajm birliklari | 5 |
| quti hajmi | 5 |
| ko‘chirish | 5 |
| bo‘yoq sarfi | 5 |
| pol materiali | 5 |
| pog‘ona va qavat | 5 |
| chiroq va kabel | 5 |
| ombor | 5 |
| qadoqlash | 15 |
| yuk tashish | 5 |
| zaxirani to‘ldirish | 5 |
| ballar | 10 |
| o‘rtacha ball | 5 |
| yetishmayotgan natija | 5 |
| ish bajarish | 10 |
| topshiriqlar | 10 |
| son topish | 10 |
| tez hisob | 5 |
| sanash | 5 |
| kundalik natija | 5 |
| navbat | 5 |

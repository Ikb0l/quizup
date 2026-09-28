"""Export the verified, published maths addition for convenient human review."""
from pathlib import Path
from collections import Counter
import csv
import hashlib
import json
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / 'server/content/math-everyday-uz-20260927'
OUT = ROOT / 'logs/math-everyday-uz-20260927'


def main():
    raw = (PACK / 'questions.json').read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    questions = json.loads(raw)['questions']
    verification = json.loads((OUT / 'verification-report.json').read_text())
    publication = json.loads((OUT / 'publication-verification.json').read_text())
    assert verification['passed'] and publication['passed']
    assert verification['packSha256'] == publication['packSha256'] == digest
    assert len(questions) == publication['newRowsMatchedToSource'] == 1000
    assert publication['activeMath'] == 2000
    csv_path = PACK / 'questions-review.csv'
    with csv_path.open('w', newline='', encoding='utf-8-sig') as stream:
        writer = csv.writer(stream)
        writer.writerow(['ID', 'Turi', 'Mavzu', 'Qiyinlik', 'Savol', 'A', 'B', 'C', 'D',
                         'To‘g‘ri variant', 'To‘g‘ri javob', 'Izoh'])
        for q in questions:
            choices = ['To‘g‘ri', 'Noto‘g‘ri'] if q['question_type'] == 'true_false' else q['options']
            writer.writerow([q['id'], q['question_type'], q['editorial']['topic'], q['difficulty'],
                             q['question_text'], *choices, *([''] * (4 - len(choices))),
                             'ABCD'[q['correct_index']], choices[q['correct_index']], q['explanation']])
    topics = Counter(q['editorial']['topic'] for q in questions)
    topic_table = '\n'.join(f'| {topic} | {count} |' for topic, count in topics.items())
    readme = f'''# Quiz Up: 1,000 additional Uzbek maths questions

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

All 1,000 new answers were independently recalculated with an exact-fraction token/stack evaluator, separate from the authoring compiler's AST evaluator. Every MCQ has four numerically different options and exactly one correct answer. The verifier extracts the actual printed claim in each true/false statement. Correct MCQ positions are 200 each; true/false answers are balanced 100/100. The longest question is {verification['maxQuestionCharacters']} characters; the longest option is {verification['maxOptionCharacters']} characters.

The new pack contains {verification['numericSkeletonCount']} numerical wording patterns after numbers are removed, each appearing once, and none identical to the old bank's patterns. This measures wording variety, not 1,000 different mathematical concepts. The ~30-second target is editorial; no player timing study has been performed.

The previous bank's 1,000 full prompts had no exact duplicates, but collapsed to 199 numerical wording patterns across 100 scenario families. All old answers passed arithmetic verification; the audit also records detached Uzbek suffixes and weak difficulty labels. Previous questions are preserved. This addition does not change the app, timers, scoring or category settings.

The runtime currently samples up to 1,000 random active questions into its category cache. All 2,000 are eligible when that cache refreshes; the current selector does not guarantee a different exercise style on every round.

The live read-back verified 1,000 new rows against this pack and preserved the previous 1,000 active maths rows. Other subject counts and category settings matched their snapshot, and {publication['unchangedContainers']} running containers retained their identities and start times. A full database backup and a scoped rollback script were retained on the VPS. The import passed a transaction rollback rehearsal and a second execution inserted zero duplicate rows.

Pack SHA-256: `{digest}`.

## Editorial topics

| Topic | New questions |
|---|---:|
{topic_table}
'''
    (PACK / 'README.md').write_text(readme)
    archive = OUT / 'math-everyday-uz-1000.zip'
    with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as bundle:
        for path in [PACK / 'questions.json', csv_path, PACK / 'README.md',
                     *sorted(PACK.glob('a-*.txt')), *sorted(PACK.glob('b-*.txt')),
                     PACK / 'a-review.md', PACK / 'b-review.md', PACK / 'root-review.md']:
            bundle.write(path, path.name)
        for name in ['previous-bank-audit.md', 'previous-bank-audit.json', 'verification-report.json',
                     'question-audit.json', 'combined-question-audit.json', 'publication-verification.json',
                     'import-result.json', 'idempotency-result.json']:
            bundle.write(OUT / name, name)
    with csv_path.open(newline='', encoding='utf-8-sig') as stream:
        csv_rows = list(csv.DictReader(stream))
    assert len(csv_rows) == 1000 and len({q['ID'] for q in csv_rows}) == 1000
    for original, exported in zip(questions, csv_rows):
        expected = (['To‘g‘ri', 'Noto‘g‘ri'] if original['question_type'] == 'true_false' else original['options'])[original['correct_index']]
        assert exported['ID'] == original['id'] and exported['To‘g‘ri javob'] == expected
    with zipfile.ZipFile(archive) as bundle:
        assert bundle.testzip() is None
        assert hashlib.sha256(bundle.read('questions.json')).hexdigest() == digest
        assert len(json.loads(bundle.read('questions.json'))['questions']) == 1000
        file_count = len(bundle.namelist())
    result = {'archive': str(archive.relative_to(ROOT)), 'archiveSha256': hashlib.sha256(archive.read_bytes()).hexdigest(),
              'files': file_count, 'csvRows': len(csv_rows),
              'packSha256': digest, 'archiveIntegrityPassed': True}
    (OUT / 'delivery-report.json').write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps(result))


if __name__ == '__main__':
    main()

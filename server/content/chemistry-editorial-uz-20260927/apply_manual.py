import json
import pathlib
import sys

root = pathlib.Path(__file__).parent
fields = ('question_text', 'options', 'correct_index', 'explanation')
before = json.loads((root / 'before.json').read_text())['questions']
reviewed = json.loads((root / 'reviewed.json').read_text())['questions']
batch = json.loads(pathlib.Path(sys.argv[1]).read_text())
for edit in batch['edits']:
    number = edit['review_number']
    row = reviewed[number - 1]
    for key, value in edit['after'].items():
        assert key in fields
        row[key] = value
(root / 'reviewed.json').write_text(json.dumps({'questions': reviewed}, ensure_ascii=False, indent=2) + '\n')
report_path = root / 'review-report.json'
report = json.loads(report_path.read_text()) if report_path.exists() else {'total': 1000, 'reviewed_numbers': [], 'batches': []}
if not batch.get('reread'):
    numbers = list(range(batch['start'], batch['end'] + 1))
    assert not set(numbers).intersection(report['reviewed_numbers'])
    report['reviewed_numbers'].extend(numbers)
    report['batches'].append({'start': batch['start'], 'end': batch['end'], 'changed': len(batch['edits']), 'note': batch['note']})
report['reviewed_count'] = len(report['reviewed_numbers'])
patches = []
reasons = {}
for path in sorted((root / 'manual-edits').glob('*.json')):
    for edit in json.loads(path.read_text())['edits']:
        reasons[edit['review_number']] = edit['reason']
for number, (old, new) in enumerate(zip(before, reviewed), 1):
    a, b = {key: old[key] for key in fields}, {key: new[key] for key in fields}
    if a != b:
        patches.append({'id': old['id'], 'review_number': number, 'before': a, 'after': b, 'reason': reasons[number], 'manualReview': True})
report['changed_count'] = len(patches)
report['unchanged_reviewed_count'] = report['reviewed_count'] - len(patches)
(root / 'patches.json').write_text(json.dumps(patches, ensure_ascii=False, indent=2) + '\n')
report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
with (root / 'review-progress.md').open('a') as ledger:
    if batch.get('reread'):
        ledger.write(f"- Qayta o‘qishdan keyingi tuzatishlar: {len(batch['edits'])} qator. {batch['note']}\n")
    else:
        ledger.write(f"- {batch['start']}–{batch['end']}: barcha matnlar, variantlar, javoblar va izohlar o‘qildi; {len(batch['edits'])} savol tahrirlandi. {batch['note']}\n")
print(f"Reviewed {report['reviewed_count']}; changed {len(patches)}")

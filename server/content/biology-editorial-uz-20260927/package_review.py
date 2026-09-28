"""Apply only explicit, manually authored edits; no text rewriting or generation."""
import copy
import hashlib
import json
from pathlib import Path

DIR = Path(__file__).resolve().parent
SOURCE = DIR.parent / 'real-world-uz-20260926/biologiya.json'
FIELDS = ('question_text', 'options', 'correct_index', 'explanation')
source = json.loads(SOURCE.read_text())
before = json.loads((DIR / 'before.json').read_text())['questions']
assert source == before, 'Original changed since snapshot'
reviewed = copy.deepcopy(before)
manual = []
for path in sorted(DIR.glob('edits-*.json')):
    manual.extend(json.loads(path.read_text()))
assert len({x['review_number'] for x in manual}) == len(manual)
patches = []
for edit in sorted(manual, key=lambda x: x['review_number']):
    n = edit['review_number']
    assert 1 <= n <= len(before)
    assert set(edit) <= {*FIELDS, 'review_number', 'reason'}
    for field in FIELDS:
        if field in edit:
            reviewed[n - 1][field] = edit[field]
    old = {field: before[n - 1][field] for field in FIELDS}
    new = {field: reviewed[n - 1][field] for field in FIELDS}
    assert old != new, f'No change for {n}'
    patches.append({'id': before[n-1]['id'], 'review_number': n,
                    'before': old, 'after': new, 'reason': edit['reason'], 'manualReview': True})
assert len(reviewed) == 1000
assert len({q['id'] for q in reviewed}) == 1000
for old, new in zip(before, reviewed):
    assert set(old) == set(new)
    assert {k: v for k, v in old.items() if k not in FIELDS} == {k: v for k, v in new.items() if k not in FIELDS}
    assert new['question_text'].strip() and new['explanation'].strip()
    assert isinstance(new['options'], list)
    assert all(isinstance(x, str) and x.strip() for x in new['options'])
    assert len(set(new['options'])) == len(new['options'])
    assert isinstance(new['correct_index'], int) and 0 <= new['correct_index'] < len(new['options'])
    if old['question_type'] == 'true_false':
        assert new['options'] == ['True', 'False']
    else:
        assert len(new['options']) == len(old['options'])
for name, value in [('manual-edits.json', manual), ('reviewed.json', {'questions': reviewed}), ('patches.json', patches)]:
    (DIR / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'total': len(reviewed), 'changed': len(patches), 'unchanged': len(reviewed)-len(patches),
 'answer_indices_changed': sum(x['before']['correct_index'] != x['after']['correct_index'] for x in patches),
 'options_changed': sum(x['before']['options'] != x['after']['options'] for x in patches),
 'source_sha256': hashlib.sha256(SOURCE.read_bytes()).hexdigest()}, ensure_ascii=False))

"""Apply explicit hand-written edits and check structure; no prose generation."""
import copy
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / 'real-world-uz-20260926' / 'fizika.json'
FIELDS = ('question_text', 'options', 'correct_index', 'explanation')
original = json.loads(SOURCE.read_text())
before = json.loads((HERE / 'before.json').read_text())['questions']
assert before == original, 'Original pack changed during the review'
assert len(before) == 1000
edits = {}
for file in sorted(HERE.glob('manual-edits-*.json')):
    page = json.loads(file.read_text())
    assert not (edits.keys() & page.keys()), f'Duplicate edits in {file.name}'
    edits.update(page)
reviewed = copy.deepcopy(before)
patches = []
for number, edit in sorted(edits.items(), key=lambda item: int(item[0])):
    index = int(number) - 1
    assert 0 <= index < 1000
    assert set(edit) <= set(FIELDS) | {'reason'}
    assert edit.get('reason')
    for field in FIELDS:
        if field in edit:
            reviewed[index][field] = edit[field]
    assert any(before[index][field] != reviewed[index][field] for field in FIELDS)
    patches.append({
        'id': before[index]['id'],
        'review_number': int(number),
        'before': {field: before[index][field] for field in FIELDS},
        'after': {field: reviewed[index][field] for field in FIELDS},
        'reason': edit['reason'],
        'manualReview': True,
    })
assert len({row['id'] for row in reviewed}) == 1000
for initial, final in zip(before, reviewed):
    assert {k: v for k, v in initial.items() if k not in FIELDS} == {
        k: v for k, v in final.items() if k not in FIELDS
    }, f"Metadata changed: {initial['id']}"
    assert isinstance(final['question_text'], str) and final['question_text'].strip()
    assert isinstance(final['explanation'], str) and final['explanation'].strip()
    assert isinstance(final['options'], list)
    assert all(isinstance(option, str) and option.strip() for option in final['options'])
    assert len(set(final['options'])) == len(final['options'])
    assert isinstance(final['correct_index'], int)
    assert 0 <= final['correct_index'] < len(final['options'])
    if final['question_type'] == 'true_false':
        assert final['options'] == ['True', 'False']
    else:
        assert final['question_type'] == 'mcq' and len(final['options']) == 4
for name, content in [('reviewed.json', {'questions': reviewed}),
                      ('patches.json', patches), ('manual-edits.json', edits)]:
    (HERE / name).write_text(json.dumps(content, ensure_ascii=False, indent=2) + '\n')
report = {
    'source_count': len(before), 'reviewed_count': len(reviewed),
    'changed_count': len(patches), 'unchanged_count': len(reviewed) - len(patches),
    'changed_review_numbers': [patch['review_number'] for patch in patches],
    'question_type_counts': {
        kind: sum(row['question_type'] == kind for row in reviewed)
        for kind in ['mcq', 'true_false']
    },
    'metadata_preserved': True,
    'canonical_tf_options_preserved': True,
    'structural_validation_passed': True,
    'linguistic_review_method': 'Every row read manually with every option, indexed answer and explanation. Changed rows reread manually; structural code does not validate natural language.',
}
(HERE / 'validation-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({key: value for key, value in report.items()
                  if key not in ['changed_review_numbers', 'linguistic_review_method']}, ensure_ascii=False))

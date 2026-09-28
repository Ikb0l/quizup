"""Record literal, individually authored edits; never judge or generate wording."""
import copy
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'server/content/math-editorial-uz-20260927'
FIELDS = ('question_text', 'options', 'correct_index', 'explanation')
before = json.loads((OUT / 'before.json').read_text())['questions']
after = copy.deepcopy(before)
reasons = {}
for file in sorted(OUT.glob('edits-*.txt')):
    for line in file.read_text().splitlines():
        if not line.strip() or line.startswith('#'):
            continue
        parts = line.split('|')
        assert len(parts) in (4, 5), (file, line)
        number = int(parts[0])
        assert 1 <= number <= 2000 and number not in reasons, number
        q = after[number - 1]
        if parts[1] != '=':
            q['question_text'] = parts[1]
        if parts[2] != '=':
            q['explanation'] = parts[2]
        if len(parts) == 5:
            q['options'] = json.loads(parts[4])
        reasons[number] = parts[3]
for file in sorted(OUT.glob('reread-*.json')):
    for edit in json.loads(file.read_text()):
        number = edit['review_number']
        for field, value in edit['after'].items():
            assert field in FIELDS
            after[number - 1][field] = value
        reasons[number] = reasons.get(number, '') + ' ' + edit['reason']
patches = []
for number, (old, new) in enumerate(zip(before, after), 1):
    a = {k: old[k] for k in FIELDS}
    b = {k: new[k] for k in FIELDS}
    assert {k:v for k,v in old.items() if k not in FIELDS} == {k:v for k,v in new.items() if k not in FIELDS}
    assert old['correct_index'] == new['correct_index']
    assert len(new['options']) == (4 if new['question_type'] == 'mcq' else 2)
    assert len(set(new['options'])) == len(new['options'])
    assert 0 <= new['correct_index'] < len(new['options'])
    if new['question_type'] == 'true_false':
        assert new['options'] == ['True', 'False']
    if a != b:
        patches.append(dict(id=old['id'], review_number=number, before=a, after=b, reason=reasons[number], manualReview=True))
    elif number in reasons:
        raise AssertionError(('No actual change', number))
assert len(before) == len(after) == len({q['id'] for q in after}) == 2000
raw = json.dumps({'questions':after}, ensure_ascii=False, indent=2) + '\n'
(OUT / 'reviewed.json').write_text(raw)
(OUT / 'patches.json').write_text(json.dumps(patches, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'total':2000,'changed':len(patches),'reviewedSha256':hashlib.sha256(raw.encode()).hexdigest(),'structuralChecksPassed':True,'linguisticChecks':'individual agent reading, not this script'}))

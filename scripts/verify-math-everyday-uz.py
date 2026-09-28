"""Independently verify printed answers, TF claims and variety of maths additions."""
from pathlib import Path
from fractions import Fraction
from collections import Counter, defaultdict
import hashlib
import importlib.util
import json
import math
import re

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / 'server/content/math-everyday-uz-20260927'
OUT = ROOT / 'logs/math-everyday-uz-20260927'
NUM = r'[-−]?\d+(?:[ \u00a0]\d{3})*(?:,\d+)?(?:/\d+)?'


def exact_arithmetic(expression):
    """Token/stack evaluator; independent of author's AST evaluation."""
    function = re.fullmatch(r'\s*(min|max)\((.*)\)\s*', expression)
    if function:
        parts, depth, start = [], 0, 0
        for i, character in enumerate(function[2]):
            if character == '(': depth += 1
            elif character == ')': depth -= 1
            elif character == ',' and depth == 0:
                parts.append(function[2][start:i]); start = i + 1
        parts.append(function[2][start:])
        assert len(parts) >= 2
        return (min if function[1] == 'min' else max)(exact_arithmetic(part) for part in parts)
    tokens = re.findall(r'ceil|floor|\d+|[()+*/-]', expression)
    assert ''.join(tokens) == re.sub(r'\s+', '', expression), expression
    values, operators = [], []
    precedence = {'+': 1, '-': 1, '*': 2, '/': 2, 'neg': 3, 'ceil': 4, 'floor': 4}

    def apply():
        operation = operators.pop()
        right = values.pop()
        if operation == 'neg':
            values.append(-right)
            return
        if operation in ('ceil', 'floor'):
            values.append(Fraction((math.ceil if operation == 'ceil' else math.floor)(right)))
            return
        left = values.pop()
        if operation == '+': result = left + right
        elif operation == '-': result = left - right
        elif operation == '*': result = left * right
        else: result = left / right
        values.append(result)

    previous = None
    for token in tokens:
        if token.isdigit(): values.append(Fraction(token))
        elif token in ('ceil', 'floor', '('): operators.append(token)
        elif token == ')':
            while operators[-1] != '(': apply()
            operators.pop()
            if operators and operators[-1] in ('ceil', 'floor'): apply()
        else:
            if token == '-' and previous in (None, '(', '+', '-', '*', '/'): token = 'neg'
            while operators and operators[-1] != '(' and (precedence[operators[-1]] > precedence[token] or precedence[operators[-1]] == precedence[token] and token != 'neg'):
                apply()
            operators.append(token)
        previous = token
    while operators: apply()
    assert len(values) == 1, expression
    return values[0]


def number(text):
    return Fraction(text.replace(' ', '').replace('\u00a0', '').replace(',', '.').replace('−', '-'))


def option_value(text):
    clock = re.fullmatch(r'(\d{1,2}):(\d{2})', text)
    if clock:
        h, m = map(int, clock.groups())
        assert 0 <= h < 24 and 0 <= m < 60
        return Fraction(60 * h + m), 'clock'
    match = re.fullmatch('(' + NUM + r')\s*(.*)', text)
    assert match, text
    return number(match[1]), match[2].strip()


def skeleton(text):
    return re.sub(r'\s+', ' ', re.sub(NUM, '#', text.casefold())).strip()


def main():
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--partial', action='store_true')
    args = parser.parse_args()
    if args.partial:
        spec = importlib.util.spec_from_file_location('math_build', ROOT / 'scripts/build-math-everyday-uz.py')
        compiler = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(compiler)
        rows = compiler.compile_sources()
        raw = json.dumps({'questions': rows}, ensure_ascii=False).encode()
    else:
        raw = (PACK / 'questions.json').read_bytes()
        rows = json.loads(raw)['questions']
    old = json.loads((ROOT / 'server/content/real-world-uz-20260926/matem.json').read_text())
    if not args.partial:
        assert len(rows) == 1000
        assert Counter(q['question_type'] for q in rows) == {'mcq': 800, 'true_false': 200}
    old_ids = {q['id'] for q in old}
    old_stems = {(q['question_type'], skeleton(q['question_text'])) for q in old}
    stems = defaultdict(list)
    families = Counter()
    for q in rows:
        assert q['id'] not in old_ids
        assert q['category'] == 'matem' and q['language'] == 'uz' and q['is_active']
        assert q['difficulty'] in ('easy', 'medium')
        assert not q.get('image') and not q.get('image_id') and not q.get('passage_text')
        assert len(q['options']) == (4 if q['question_type'] == 'mcq' else 2)
        assert len(set(q['options'])) == len(q['options'])
        assert 8 <= len(q['question_text']) <= 175 and len(q['question_text'].split()) <= 28
        assert all(len(o) <= 48 and len(o.split()) <= 7 for o in q['options'])
        assert 8 <= len(q['explanation']) <= 300
        assert not re.search(r'[А-Яа-яЁё]', q['question_text'] + ' '.join(q['options']) + q['explanation'])
        assert not re.search(r'\b(?:litr|qavat|daqiqa|soniya|soat|kun)\s+(?:ga|dan|ni|ning)\b', q['question_text']), q['question_text']
        proof = q['verification']
        result = exact_arithmetic(proof['expression'])
        assert result == Fraction(proof['answer_fraction']), q['question_text']
        if q['question_type'] == 'mcq':
            parsed = [option_value(o) for o in q['options']]
            assert len({u for _, u in parsed}) == 1
            assert len({v for v, _ in parsed}) == 4
            answer = result % 1440 if parsed[0][1] == 'clock' else result
            assert parsed[q['correct_index']][0] == answer
            assert sum(v == answer for v, _ in parsed) == 1
            assert q['options'][q['correct_index']] == proof['answer_text']
        else:
            assert q['options'] == ['True', 'False']
            quantities = re.findall(r'\d{1,2}:\d{2}|' + NUM, q['question_text'])
            assert quantities, q['question_text']
            last = quantities[-1]
            if ':' in last:
                h, m = map(int, last.split(':')); assert 0 <= h < 24 and 0 <= m < 60
                claim = Fraction(60 * h + m)
            else:
                claim = number(last)
            assert claim == Fraction(proof['claim_fraction']), (q['question_text'], claim, proof['claim_fraction'])
            assert q['correct_index'] == int(result != claim)
        key = (q['question_type'], skeleton(q['question_text']))
        assert key not in old_stems, ('Numeric stem repeats old bank', q['question_text'])
        stems[key].append(q['id'])
        families[q['editorial']['family']] += 1
    assert len({q['id'] for q in rows}) == len(rows)
    assert len({q['import_fingerprint'] for q in rows}) == len(rows)
    assert max(map(len, stems.values())) <= 2, [(s, len(ids)) for s, ids in stems.items() if len(ids) > 2]
    positions = Counter(q['correct_index'] for q in rows if q['question_type'] == 'mcq')
    if not args.partial:
        assert positions == {0: 200, 1: 200, 2: 200, 3: 200}
    truths = Counter(q['correct_index'] for q in rows if q['question_type'] == 'true_false')
    if not args.partial:
        assert truths == {0: 100, 1: 100}
    report = {'passed': True, 'total': len(rows), 'types': dict(Counter(q['question_type'] for q in rows)),
              'independentlyRecalculatedAnswers': len(rows),
              'mcqAnswerPositions': dict(positions), 'tfAnswerCounts': dict(truths),
              'numericSkeletonCount': len(stems), 'maxNumericSkeletonRepetition': max(map(len, stems.values())),
              'numericSkeletonsSharedWithOldBank': 0, 'families': len(families),
              'maxQuestionCharacters': max(len(q['question_text']) for q in rows),
              'maxOptionCharacters': max(len(o) for q in rows for o in q['options']),
              'packSha256': hashlib.sha256(raw).hexdigest(),
              'method': 'Independent token/stack exact-fraction evaluation of printed MCQ options and extracted TF claims',
              'limitations': ['Skeleton diversity is a measured wording signal, not proof of 1,000 different mathematical concepts.', 'The 30-second target is editorial; actual difficulty has not been measured with players.']}
    if not args.partial:
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / 'verification-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    main()

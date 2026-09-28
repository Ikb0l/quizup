"""Compile directly authored maths additions and retain verifiable calculation proofs."""
from pathlib import Path
from collections import Counter
import ast
from fractions import Fraction
import hashlib
import json
import math
import operator
import re
import uuid

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / 'server/content/math-everyday-uz-20260927'
OUT = ROOT / 'logs/math-everyday-uz-20260927'
PREFIX = 'math-everyday-uz-20260927:'
NAMESPACE = uuid.UUID('dff752b6-abca-4425-aa15-3681756c36e4')
OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv}


def arithmetic(expression):
    def visit(node):
        if isinstance(node, ast.Expression):
            return visit(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, int):
            return Fraction(node.value)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
            return -visit(node.operand)
        if isinstance(node, ast.BinOp) and type(node.op) in OPS:
            return OPS[type(node.op)](visit(node.left), visit(node.right))
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in ('ceil', 'floor') and len(node.args) == 1 and not node.keywords:
            return Fraction((math.ceil if node.func.id == 'ceil' else math.floor)(visit(node.args[0])))
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in ('min', 'max') and len(node.args) >= 2 and not node.keywords:
            return (min if node.func.id == 'min' else max)(visit(arg) for arg in node.args)
        raise ValueError('Unsupported arithmetic: ' + ast.dump(node))
    return visit(ast.parse(expression, mode='eval'))


def numeric_label(label):
    clock = re.fullmatch(r'(\d{1,2}):(\d{2})', label)
    if clock:
        hour, minute = map(int, clock.groups())
        assert 0 <= hour < 24 and 0 <= minute < 60, label
        return Fraction(hour * 60 + minute), 'clock'
    match = re.fullmatch(r'([-−]?\d[\d ]*(?:,\d+)?(?:/\d+)?)\s*(.*)', label)
    assert match, label
    number, unit = match.groups()
    return Fraction(number.replace(' ', '').replace(',', '.').replace('−', '-')), unit.strip()


def compile_sources():
    rows = []
    mcq_count = 0
    for path in sorted([*PACK.glob('a-*.txt'), *PACK.glob('b-*.txt')]):
        kind = topic = difficulty = family = None
        for line_number, line in enumerate(path.read_text().splitlines(), 1):
            if not line.strip() or line.startswith('#'):
                continue
            if line.startswith('@'):
                parts = [p.strip() for p in line[1:].split('|')]
                assert len(parts) == 4, (path.name, line_number)
                kind, topic, difficulty, family = parts
                assert kind in ('mcq', 'tf') and difficulty in ('easy', 'medium') and re.fullmatch(r'[a-z0-9_-]+', family)
                continue
            fields = [re.sub(r'\s+', ' ', p).strip() for p in line.split('|')]
            assert kind, (path.name, line_number)
            if kind == 'mcq':
                assert len(fields) == 7, (path.name, line_number, len(fields))
                prompt, correct, wrong1, wrong2, wrong3, explanation, expression = fields
                options = [correct, wrong1, wrong2, wrong3]
                correct_index = mcq_count % 4
                options.insert(correct_index, options.pop(0))
                mcq_count += 1
                question_type = 'mcq'
                value = arithmetic(expression)
                labels = [numeric_label(o) for o in options]
                assert len({unit for _, unit in labels}) == 1, (path.name, line_number, 'Mixed units')
                assert len({number for number, _ in labels}) == 4, (path.name, line_number, 'Numerically duplicate options')
                target = value % 1440 if labels[0][1] == 'clock' else value
                assert labels[correct_index][0] == target, (path.name, line_number, value, correct)
                assert sum(v == target for v, _ in labels) == 1
                proof = {'expression': expression, 'answer_fraction': str(value), 'answer_text': correct, 'unit': labels[0][1]}
            else:
                assert len(fields) == 5, (path.name, line_number, len(fields))
                prompt, truth, explanation, expression, claim = fields
                assert truth in ('T', 'F')
                value = arithmetic(expression)
                claimed = Fraction(claim)
                assert (value == claimed) == (truth == 'T'), (path.name, line_number, value, claimed, truth)
                options, correct_index, question_type = ['True', 'False'], int(truth == 'F'), 'true_false'
                proof = {'expression': expression, 'answer_fraction': str(value), 'claim_fraction': str(claimed), 'truth': truth == 'T'}
            assert 8 <= len(prompt) <= 175 and len(prompt.split()) <= 28, (path.name, line_number, 'Prompt length', len(prompt))
            assert all(0 < len(o) <= 48 and len(o.split()) <= 7 for o in options)
            assert len(set(o.casefold() for o in options)) == len(options)
            assert 8 <= len(explanation) <= 300
            identity = '|'.join(('matem', question_type, prompt))
            fingerprint = hashlib.sha256(identity.encode()).hexdigest()
            row = {
                'id': str(uuid.uuid5(NAMESPACE, identity)), 'category': 'matem',
                'difficulty': difficulty, 'question_type': question_type, 'question_text': prompt,
                'options': options, 'correct_index': correct_index, 'explanation': explanation,
                'language': 'uz', 'is_active': True, 'created_via': 'import',
                'source_reference': 'Quiz Up — kundalik matematika uchun bevosita yozilgan savollar (2026-09)',
                'seed_source_key': PREFIX + fingerprint, 'import_fingerprint': fingerprint,
                'editorial': {'topic': topic, 'family': path.name[0] + ':' + family,
                              'authored_file': path.name, 'line': line_number,
                              'provenance': 'Direct authoring without online banks or generation APIs.'},
                'verification': proof,
            }
            rows.append(row)
    assert len({q['id'] for q in rows}) == len(rows), 'Repeated question prompts'
    return rows


def main():
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--partial', action='store_true')
    args = parser.parse_args()
    rows = compile_sources()
    counts = Counter(q['question_type'] for q in rows)
    if not args.partial:
        assert len(rows) == 1000 and counts == {'mcq': 800, 'true_false': 200}, counts
        truth = Counter(q['correct_index'] for q in rows if q['question_type'] == 'true_false')
        assert truth == {0: 100, 1: 100}, truth
        OUT.mkdir(parents=True, exist_ok=True)
        (PACK / 'questions.json').write_text(json.dumps({'questions': rows}, ensure_ascii=False, indent=2) + '\n')
        report = {'total': len(rows), 'types': dict(counts), 'topics': dict(Counter(q['editorial']['topic'] for q in rows)),
                  'families': len({q['editorial']['family'] for q in rows}),
                  'maxQuestionCharacters': max(len(q['question_text']) for q in rows),
                  'maxOptionCharacters': max(len(o) for q in rows for o in q['options'])}
        (OUT / 'build-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'total': len(rows), 'types': dict(counts)}, ensure_ascii=False))


if __name__ == '__main__':
    main()

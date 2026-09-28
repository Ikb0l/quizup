"""Audit repeated numerical stems and independently check the earlier maths bank.

Read-only: numerical skeletons are repetition signals, not semantic equivalence.
"""
from pathlib import Path
from collections import Counter, defaultdict
from fractions import Fraction
import ast
import hashlib
import importlib.util
import json
import re

ROOT = Path(__file__).resolve().parents[1]
OLD = ROOT / 'server/content/real-world-uz-20260926'
OUT = ROOT / 'logs/math-everyday-uz-20260927'
NUM = r'[-−]?\d+(?:[ \u00a0]\d{3})*(?:,\d+)?(?:/\d+)?'


def skeleton(text):
    text = re.sub(NUM, '#', text.casefold())
    return re.sub(r'\s+', ' ', text).strip()


def groups(rows):
    buckets = defaultdict(list)
    for q in rows:
        buckets[(q['question_type'], skeleton(q['question_text']))].append(q)
    return buckets


def load_module(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    rows = json.loads((OLD / 'matem.json').read_text())
    assert len(rows) == 1000
    oracle = load_module('old_math_verifier', 'verify-real-world-uz.py')
    printed = load_module('printed_math_verifier', 'verify-math-everyday-uz.py')
    author = load_module('old_math_author', 'author-real-world-math.py')
    live_rows = json.loads((OUT / 'previous-active-math.json').read_text())
    live_by_id = {q['id']: q for q in live_rows}
    keys = ['id', 'category', 'difficulty', 'question_type', 'question_text', 'options',
            'correct_index', 'explanation', 'language', 'is_active', 'source_reference',
            'created_via', 'seed_source_key', 'import_fingerprint']
    assert len(live_by_id) == len(live_rows) == len(rows)
    for q in rows:
        assert {k: q[k] for k in keys} == {k: live_by_id[q['id']][k] for k in keys}, q['id']
    indexed = {q['question_text']: q for q in rows}
    proofs = json.loads((OLD / 'math-proofs.json').read_text())
    checked = 0
    for proof in proofs:
        q = indexed[proof['question_text']]
        result = oracle.arithmetic(proof['expression'])
        assert result == Fraction(proof['answer_fraction'])
        if q['question_type'] == 'mcq':
            actual = q['options'][q['correct_index']]
            assert actual == proof['answer_text']
            values = [printed.option_value(option) for option in q['options']]
            target = result % 24 * 60 if values[0][1] == 'clock' else result
            assert values[q['correct_index']][0] == target, q['question_text']
            assert sum(value == target for value, _ in values) == 1, q['question_text']
        else:
            clocks = re.findall(r'(\d{1,2}):00', q['question_text'])
            if clocks:
                displayed = Fraction(clocks[-1])
                assert displayed == Fraction(proof['claim_fraction']) % 24
            else:
                matches = re.findall(NUM, q['question_text'])
                assert matches, q['question_text']
                displayed = Fraction(matches[-1].replace(' ', '').replace('\u00a0', '').replace(',', '.').replace('−', '-'))
                assert displayed == Fraction(proof['claim_fraction']), (q['question_text'], displayed, proof)
            assert q['correct_index'] == int(result != Fraction(proof['claim_fraction']))
        checked += 1
    buckets = groups(rows)
    repeated = [(key, qs) for key, qs in buckets.items() if len(qs) > 1]
    affixes = [q for q in rows if re.search(r'\b(?:litr|qavat|daqiqa|soniya|soat|kun)\s+ga\b', q['question_text'])]
    operators = Counter()
    for scenario in author.SCENARIOS:
        count = sum(isinstance(n, ast.BinOp) for n in ast.walk(ast.parse(scenario[4], mode='eval')))
        operators[(scenario[1], count)] += 1
    proof_by_prompt = {p['question_text']: p for p in proofs}
    constant_answer_families = []
    for family_index in range(100):
        family = rows[family_index * 10:(family_index + 1) * 10]
        mcqs = [q for q in family if q['question_type'] == 'mcq']
        answers = {Fraction(proof_by_prompt[q['question_text']]['answer_fraction']) for q in mcqs}
        if len(answers) == 1:
            constant_answer_families.append({'familyNumber': family_index + 1,
                                             'firstPrompt': mcqs[0]['question_text'],
                                             'correctAnswer': mcqs[0]['options'][mcqs[0]['correct_index']],
                                             'numericalCases': len(mcqs)})
    report = {
        'scope': 'Earlier 1,000 authored mathematics questions; no database changes',
        'total': len(rows), 'exactAnswerChecksPassed': checked,
        'matchedToLiveSnapshot': len(live_rows),
        'liveSnapshotSha256': hashlib.sha256((OUT / 'previous-active-math.json').read_bytes()).hexdigest(),
        'exactPromptDuplicateGroups': sum(n > 1 for n in Counter(q['question_text'] for q in rows).values()),
        'numericSkeletonCount': len(buckets),
        'numericSkeletonGroupSizes': dict(Counter(len(qs) for qs in buckets.values())),
        'questionsInRepeatedNumericSkeletons': sum(len(qs) for _, qs in repeated),
        'repeatedNumericSkeletonGroups': len(repeated),
        'maxNumericSkeletonRepetition': max(map(len, buckets.values())),
        'originalScenarioFamilies': len(author.SCENARIOS),
        'mediumRecordsFromSingleOperatorFamilies': operators[('medium', 1)] * 10,
        'familiesWithSameAnswerAcrossAllFiveMCQCases': len(constant_answer_families),
        'constantAnswerFamilyExamples': constant_answer_families,
        'difficultyOperatorCountsByScenarioFamily': {f'{difficulty}:{count}': n for (difficulty, count), n in operators.items()},
        'genericDistractorFunctionUsedForAllMCQs': True,
        'detachedUzbekSuffixCandidates': len(affixes),
        'detachedSuffixExamples': [{'id': q['id'], 'prompt': q['question_text']} for q in affixes],
        'repetitionExamples': [{'type': key[0], 'skeleton': key[1], 'count': len(qs), 'prompts': [q['question_text'] for q in qs]} for key, qs in repeated[:12]],
        'limitations': ['Numeric skeletons do not detect every semantic paraphrase.', 'Arithmetic operator count does not independently establish player difficulty.', 'Existing content remains active; this audit does not silently remove questions.'],
        'sourceSha256': hashlib.sha256((OLD / 'matem.json').read_bytes()).hexdigest(),
    }
    (OUT / 'previous-bank-audit.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    summary = {k: v for k, v in report.items() if k not in ('detachedSuffixExamples', 'repetitionExamples', 'difficultyOperatorCountsByScenarioFamily', 'constantAnswerFamilyExamples')}
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == '__main__':
    main()

"""Print a numbered page for direct editorial reading, without judging content."""
from pathlib import Path
import json
import sys

root = Path(__file__).resolve().parents[1]
questions = json.loads((root / 'server/content/math-editorial-uz-20260927/before.json').read_text())['questions']
first, last = map(int, sys.argv[1:3])
assert 1 <= first <= last <= len(questions)
for number in range(first, last + 1):
    q = questions[number - 1]
    choices = ' | '.join(('✓' if i == q['correct_index'] else '') + option for i, option in enumerate(q['options']))
    print(f"{number}. {q['question_text']}\n{choices}\n{q['explanation']}")

"""Compile directly authored Uzbek questions. No network or generation APIs.

MCQ records: prompt | correct option | three distractors | explanation.
TF records: statement | T/F | explanation.
Section headers: @mcq/@tf | topic | difficulty.
"""
from pathlib import Path
from collections import Counter
import hashlib
import json
import re
import uuid

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / "server/content/real-world-uz-20260926"
REPORT = ROOT / "logs/real-world-uz-20260926"
NAMESPACE = uuid.UUID("dff752b6-abca-4425-aa15-3681756c36e4")
CATEGORIES = ("biologiya", "fizika", "kimyo", "matem")

def normal(value):
    return re.sub(r"\s+", " ", value.strip())

def compile_category(category):
    output = []
    mcq_count = 0
    for path in sorted(PACK.glob(category + "-*.txt")):
        kind = topic = difficulty = None
        for line_number, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if not raw.strip() or raw.startswith("#"):
                continue
            if raw.startswith("@"):
                kind, topic, difficulty = (normal(x) for x in raw[1:].split("|"))
                assert kind in ("mcq", "tf"), (path, line_number)
                assert difficulty in ("easy", "medium", "hard"), (path, line_number)
                continue
            fields = [normal(x) for x in raw.split("|")]
            assert kind is not None, (path, line_number, "Missing section")
            if kind == "mcq":
                assert len(fields) == 6, (path, line_number, len(fields))
                prompt, correct, *tail = fields
                options = [correct] + tail[:3]
                explanation = tail[3]
                correct_index = mcq_count % 4
                # Reproducible placement; selected answer positions remain balanced.
                options.insert(correct_index, options.pop(0))
                mcq_count += 1
                question_type = "mcq"
            else:
                assert len(fields) == 3, (path, line_number, len(fields))
                prompt, truth, explanation = fields
                assert truth in ("T", "F"), (path, line_number)
                options, correct_index = ["True", "False"], int(truth == "F")
                question_type = "true_false"
            assert 8 <= len(prompt) <= 185, (path, line_number, "Prompt length", len(prompt))
            assert len(prompt.split()) <= 28, (path, line_number, "Prompt words")
            assert all(0 < len(x) <= 48 and len(x.split()) <= 7 for x in options), (path, line_number, "Options")
            assert len(set(x.casefold() for x in options)) == len(options), (path, line_number, "Duplicate choices")
            assert 8 <= len(explanation) <= 300, (path, line_number, "Explanation")
            identity = "|".join((category, question_type, prompt))
            fingerprint = hashlib.sha256(identity.encode()).hexdigest()
            output.append({
                "id": str(uuid.uuid5(NAMESPACE, identity)), "category": category,
                "difficulty": difficulty, "question_type": question_type,
                "question_text": prompt, "options": options, "correct_index": correct_index,
                "explanation": explanation, "language": "uz", "is_active": True,
                "source_reference": "Quiz Up — bevosita yozilgan mualliflik savollari (2026-09)",
                "created_via": "import", "seed_source_key": "real-world-uz-20260926:" + fingerprint,
                "import_fingerprint": fingerprint,
                "editorial": {"topic": topic, "authored_file": path.name, "line": line_number,
                    "provenance": "Direct authoring; no online question bank or generation API."},
            })
    prompts = [re.sub(r"[^\w]", "", q["question_text"].casefold()) for q in output]
    repeated = [p for p, n in Counter(prompts).items() if n > 1]
    assert not repeated, (category, "Repeated prompts", repeated[:5])
    return output

def main():
    REPORT.mkdir(parents=True, exist_ok=True)
    categories = {category: compile_category(category) for category in CATEGORIES}
    report = {}
    for category, questions in categories.items():
        (PACK / (category + ".json")).write_text(json.dumps(questions, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        report[category] = {
            "count": len(questions), "types": dict(Counter(q["question_type"] for q in questions)),
            "difficulty": dict(Counter(q["difficulty"] for q in questions)),
            "tf_answers": dict(Counter(q["correct_index"] for q in questions if q["question_type"] == "true_false")),
            "mcq_positions": dict(Counter(q["correct_index"] for q in questions if q["question_type"] == "mcq")),
            "max_prompt_characters": max((len(q["question_text"]) for q in questions), default=0),
            "max_option_characters": max((len(o) for q in questions for o in q["options"]), default=0),
            "topics": dict(Counter(q["editorial"]["topic"] for q in questions)),
        }
    combined = [q for rows in categories.values() for q in rows]
    (PACK / "questions.json").write_text(json.dumps({"questions": combined}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (REPORT / "build-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({category: r["count"] for category, r in report.items()}))

if __name__ == "__main__":
    main()

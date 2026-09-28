# Follow-up editorial audit — 2026-09-27

The user's criticism is supported by the inspected content. The published bank's structural, arithmetic and deployment checks passed, but those checks did not establish natural Uzbek, strong distractors or competitive difficulty. The first delivery overstated its editorial readiness.

## Scope and findings

Reviewed the mathematics authoring logic and its 100 scenario definitions, and inspected a reproducible random sample of 46 published records (16 mathematics and 10 each biology, physics and chemistry; seed 29). This follow-up is not a fresh exhaustive language or factual audit of all 4,000 records.

- Mathematics has 100 scenario families, each repeated with five numeric cases in each format. Numerical variation is useful for practice but overrepresents familiar operations in competitive play.
- Of 73 families tagged medium, 42 use a single arithmetic operator. These account for 420 medium-tagged records. Operator count alone is not a difficulty measure, but multiple examples are basic multiplication, division or subtraction and their labels are too generous for the requested game.
- All 500 mathematics MCQ use a shared generic distractor function. The 480 outside the probability families largely use nearby increments such as answer + 1, answer − 1 and answer + 2, or ±1,000 for prices. For example, a 3 km conversion has 2,999/3,000/3,001/3,002 m options. These do not represent useful competing methods or misconceptions.
- Thirty mathematics prompts were flagged for detached suffixes after unit words. Confirmed examples include `0,25 litr ga teng` and `17 qavat ga keladi`. The latter also needs ordinal wording: `17-qavatga chiqadi`. Some complete sentences, such as the repeated water-removal statements, also need rewriting for natural rhythm.
- Biology examples still contain weak distractors, including `Har bir hasharotni changlatadi` for planting flowers. Factual correctness of the selected answer does not make these competing options plausible.
- True/false often telegraphs the answer through absolute wording or arbitrary near-miss numbers. Across all records, an automated scan found absolute-word candidates in 80 biology, 50 physics and 107 chemistry prompts. These are review candidates, not automatic errors; scientific definitions can validly use such wording.

## Revision standard

Write short, idiomatic Uzbek sentences directly, including correct suffixes and familiar everyday terms. Make a substantial share of questions require interpretation, comparison, choosing a method, or two connected steps. Derive numerical alternatives from specific mistakes, and make conceptual alternatives belong to the same domain. Retain some approachable warm-up questions. Use true/false mainly for meaningful misconceptions, with one clear claim per statement. Treat difficulty labels as provisional until player accuracy and response times provide evidence.

Increase the variety of situations and reasoning methods while revising the weakest existing entries. A larger total alone does not address these observed weaknesses. No new production count or blanket live replacement is assumed from the user's request for an assessment.

## Concrete preview

`matem-preview.json` contains 12 directly authored replacement examples: eight MCQ and four true/false. They cover successive percentage changes, rounding required capacity upwards, area/unit conversion, combined output rates, unit-price comparison, discounts with fixed fees, recipe scaling, average speed, averages versus individual data, reverse percentages and equal perimeter versus area.

All 12 answer claims were checked with exact arithmetic or concrete counterexamples; options are unique and answer positions are balanced. The maximum prompt is 115 characters and maximum option is 12 characters. These examples are an editorial preview and have not been imported into the live question bank. The original live bank, timers and settings are unchanged in this follow-up.

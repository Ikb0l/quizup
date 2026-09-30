-- Import deduplication deliberately includes inactive and staged questions.
-- The catalogue's partial active-only index cannot serve that lookup, making
-- a 5,000-row publication repeatedly scan the entire topic's question bank.
CREATE INDEX questions_import_selection_lookup ON questions(category,selection_key,bank_import_id);

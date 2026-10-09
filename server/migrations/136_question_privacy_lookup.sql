-- Privacy checks deliberately inspect all copies, including inactive or invalid
-- questions. The valid-only selection index cannot cover these lookups, and the
-- category-first import index scans across every topic during cache warmup.
CREATE INDEX questions_content_privacy_lookup ON questions(selection_key) INCLUDE(category);

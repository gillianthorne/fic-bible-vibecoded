-- A scene's expected words (docs/spec.md, Data model): a target the
-- author types, not a count of the file, so it is stored like any other
-- field. Null until set. A chapter's is the sum of its scenes', at read time.

ALTER TABLE scenes ADD COLUMN expected_words INTEGER CHECK (expected_words IS NULL OR expected_words >= 1);

-- Hiding a chapter or scene (docs/spec.md, Navigation tree), as works are
-- hidden in 0007: a hidden one leaves the overviews, wordcounts, prose
-- views, export and search, and is listed under its parent's Hidden group
-- instead. A hidden chapter hides every scene in it. Nothing is deleted;
-- folders and files are untouched. 0 is shown, 1 is hidden.

ALTER TABLE chapters ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1));
ALTER TABLE scenes ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1));

ALTER TABLE `documents` ADD `kept_in_place` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- A file Outpost placed is in the document's own folder, or is a chapter in a book's folder Outpost made.
-- Anything else was recorded where it lay (a Calibre folder used in place) and is the person's to keep.
UPDATE `documents` SET `kept_in_place` = 1
WHERE substr(`rel_path`, 1, length('documents/' || `id` || '/')) <> 'documents/' || `id` || '/'
  AND `id` NOT IN (SELECT `document_id` FROM `book_chapters`);

CREATE TABLE `reference_highlights` (
	`id` text PRIMARY KEY NOT NULL,
	`archive` text NOT NULL,
	`archive_title` text NOT NULL,
	`path` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`exact` text NOT NULL,
	`prefix` text DEFAULT '' NOT NULL,
	`suffix` text DEFAULT '' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `reference_highlights_page_idx` ON `reference_highlights` (`archive`,`path`);
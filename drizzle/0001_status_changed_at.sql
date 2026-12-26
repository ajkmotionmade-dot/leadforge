ALTER TABLE `businesses` ADD `status_changed_at` text NOT NULL DEFAULT '';--> statement-breakpoint
UPDATE `businesses` SET `status_changed_at` = `updated_at`;

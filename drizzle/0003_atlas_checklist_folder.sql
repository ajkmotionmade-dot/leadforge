CREATE TABLE `checklist_items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`business_id` integer NOT NULL,
	`key` text,
	`label` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`done_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `checklist_business_key_idx` ON `checklist_items` (`business_id`,`key`);--> statement-breakpoint
CREATE TABLE `client_links` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`business_id` integer NOT NULL,
	`label` text NOT NULL,
	`url` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `client_links_business_idx` ON `client_links` (`business_id`);--> statement-breakpoint
CREATE TABLE `client_notes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`business_id` integer NOT NULL,
	`body` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `client_notes_business_idx` ON `client_notes` (`business_id`);--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`business_id` integer,
	`title` text NOT NULL,
	`assignee` text,
	`due_date` text,
	`done_at` text,
	`created_by` text DEFAULT 'you' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `tasks_due_idx` ON `tasks` (`due_date`);--> statement-breakpoint
CREATE INDEX `tasks_business_idx` ON `tasks` (`business_id`);--> statement-breakpoint
ALTER TABLE `businesses` ADD `contact_name` text;--> statement-breakpoint
ALTER TABLE `businesses` ADD `contact_role` text;--> statement-breakpoint
ALTER TABLE `businesses` ADD `best_time_to_call` text;--> statement-breakpoint
ALTER TABLE `businesses` ADD `preferred_contact` text;--> statement-breakpoint
INSERT INTO `client_notes` (`business_id`, `body`, `created_at`) SELECT `id`, trim(`notes`), `updated_at` FROM `businesses` WHERE trim(coalesce(`notes`, '')) <> '';

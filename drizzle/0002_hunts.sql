CREATE TABLE `hunts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`status` text DEFAULT 'running' NOT NULL,
	`region` text,
	`niche` text,
	`max_leads` integer NOT NULL,
	`added` integer DEFAULT 0 NOT NULL,
	`summary` text,
	`error` text
);

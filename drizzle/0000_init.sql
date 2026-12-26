CREATE TABLE `businesses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`phone` text,
	`email` text,
	`website` text,
	`address` text,
	`suburb` text,
	`region` text NOT NULL,
	`niche` text DEFAULT 'Other' NOT NULL,
	`lat` real,
	`lng` real,
	`google_rating` real,
	`review_count` integer,
	`socials` text DEFAULT '[]' NOT NULL,
	`source` text NOT NULL,
	`hermes_reason` text,
	`status` text DEFAULT 'New' NOT NULL,
	`assigned_to` text,
	`follow_up_date` text,
	`is_favourite` integer DEFAULT false NOT NULL,
	`notes` text,
	`geocoded_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `businesses_status_idx` ON `businesses` (`status`);--> statement-breakpoint
CREATE INDEX `businesses_created_idx` ON `businesses` (`created_at`);--> statement-breakpoint
CREATE TABLE `geocode_cache` (
	`query` text PRIMARY KEY NOT NULL,
	`lat` real,
	`lng` real,
	`fetched_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `hermes_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`received_at` text NOT NULL,
	`added` integer NOT NULL,
	`skipped` integer NOT NULL,
	`details` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `outreach` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`business_id` integer NOT NULL,
	`type` text NOT NULL,
	`outcome` text,
	`notes` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `outreach_business_idx` ON `outreach` (`business_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `site_checks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`business_id` integer NOT NULL,
	`checked_at` text NOT NULL,
	`score` integer NOT NULL,
	`has_website` integer NOT NULL,
	`issues` text DEFAULT '[]' NOT NULL,
	`load_ms` integer,
	`is_https` integer,
	`is_mobile_friendly` integer,
	`copyright_year` integer,
	`pagespeed_mobile` integer,
	`screenshot_path` text,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `site_checks_business_idx` ON `site_checks` (`business_id`,`checked_at`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`password_hash` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`);
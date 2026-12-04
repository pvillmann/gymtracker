CREATE TABLE `external_workouts` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer NOT NULL,
	`type` text NOT NULL,
	`title` text,
	`source` text,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `external_workouts_user_time_idx` ON `external_workouts` (`user_id`,`started_at`);
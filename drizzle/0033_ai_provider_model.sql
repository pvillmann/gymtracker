ALTER TABLE `users` ADD `ai_provider` text DEFAULT 'anthropic' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `ai_model` text DEFAULT 'claude-haiku-5-5' NOT NULL;
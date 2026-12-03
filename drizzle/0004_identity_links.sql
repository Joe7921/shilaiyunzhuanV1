CREATE TABLE `kitchen_identity_links` (
	`provider` text NOT NULL,
	`subject` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`provider`, `subject`),
	CONSTRAINT "identity_provider_clerk" CHECK("kitchen_identity_links"."provider" = 'clerk')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `identity_provider_user` ON `kitchen_identity_links` (`provider`,`user_id`);
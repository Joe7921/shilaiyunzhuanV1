CREATE TABLE `kitchen_upload_tickets` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`staging_key` text NOT NULL,
	`image_key` text NOT NULL,
	`mime` text NOT NULL,
	`expected_bytes` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`lease_id` text,
	`lease_expires_at` text,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	CONSTRAINT "upload_ticket_status" CHECK("kitchen_upload_tickets"."status" IN ('pending','processing','complete','failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kitchen_upload_tickets_staging_key_unique` ON `kitchen_upload_tickets` (`staging_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `kitchen_upload_tickets_image_key_unique` ON `kitchen_upload_tickets` (`image_key`);--> statement-breakpoint
CREATE INDEX `kitchen_upload_tickets_user_created` ON `kitchen_upload_tickets` (`user_id`,`created_at`);
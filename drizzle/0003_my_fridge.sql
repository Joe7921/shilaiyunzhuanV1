CREATE TABLE `kitchen_fridge_events` (
	`user_id` text NOT NULL,
	`revision` integer NOT NULL,
	`operation_id` text NOT NULL,
	`day` text NOT NULL,
	`payload` text NOT NULL,
	PRIMARY KEY(`user_id`, `revision`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fridge_user_operation` ON `kitchen_fridge_events` (`user_id`,`operation_id`);
--> statement-breakpoint
INSERT INTO kitchen_fridge_events (user_id,revision,operation_id,day,payload)
SELECT user_id,0,'legacy',date('now','+8 hours'),data FROM kitchen_planner_state WHERE section='pantry';
--> statement-breakpoint
CREATE TRIGGER fridge_legacy_insert BEFORE INSERT ON kitchen_planner_state WHEN NEW.section='pantry'
BEGIN SELECT RAISE(ABORT,'fridge_migrated'); END;
--> statement-breakpoint
CREATE TRIGGER fridge_legacy_update BEFORE UPDATE ON kitchen_planner_state WHEN NEW.section='pantry'
BEGIN SELECT RAISE(ABORT,'fridge_migrated'); END;

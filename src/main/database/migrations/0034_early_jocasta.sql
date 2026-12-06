CREATE TABLE "machine_commands" (
	"id" serial PRIMARY KEY NOT NULL,
	"target_machine_id" varchar(64) NOT NULL,
	"command_type" varchar(30) NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"result_message" varchar(255),
	"created_at" timestamp DEFAULT now() NOT NULL,
	"completed_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "machines" (
	"id" serial PRIMARY KEY NOT NULL,
	"machine_id" varchar(64) NOT NULL,
	"machine_name" varchar(120) NOT NULL,
	"role" varchar(10) NOT NULL,
	"app_version" varchar(20),
	"last_seen_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "machines_machine_id_unique" UNIQUE("machine_id")
);
--> statement-breakpoint
ALTER TABLE "user_sessions" ADD COLUMN "machine_id" varchar(64);--> statement-breakpoint
CREATE INDEX "idx_machine_commands_target_status" ON "machine_commands" USING btree ("target_machine_id","status");--> statement-breakpoint
CREATE INDEX "idx_machines_last_seen" ON "machines" USING btree ("last_seen_at");--> statement-breakpoint
CREATE INDEX "idx_user_sessions_machine" ON "user_sessions" USING btree ("machine_id");
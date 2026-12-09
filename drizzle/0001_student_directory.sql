CREATE TABLE "training_progress" (
	"plan_id" uuid PRIMARY KEY NOT NULL,
	"total" integer NOT NULL,
	"completed" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_progress_total_check" CHECK ("training_progress"."total" between 1 and 120),
	CONSTRAINT "training_progress_completed_check" CHECK ("training_progress"."completed" between 0 and "training_progress"."total")
);
--> statement-breakpoint
ALTER TABLE "student" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "student" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "training_progress" ADD CONSTRAINT "training_progress_plan_id_training_plan_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."training_plan"("id") ON DELETE no action ON UPDATE no action;
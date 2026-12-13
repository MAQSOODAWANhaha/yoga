CREATE TABLE "cycle_task" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"retry_task_id" uuid,
	"student_id" uuid NOT NULL,
	"teacher_id" text NOT NULL,
	"plan_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"assessment_task_id" uuid,
	"total_sessions" integer NOT NULL,
	"weekly_lessons" integer NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"outline" jsonb,
	"phase_details" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"running_phases" integer[] DEFAULT '{}' NOT NULL,
	"failed_phases" integer[] DEFAULT '{}' NOT NULL,
	"error_message" text,
	"result_plan_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cycle_task_sessions_check" CHECK ("cycle_task"."total_sessions" between 12 and 120 and "cycle_task"."weekly_lessons" between 1 and 7)
);
--> statement-breakpoint
ALTER TABLE "cycle_task" ADD CONSTRAINT "cycle_task_student_id_student_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."student"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle_task" ADD CONSTRAINT "cycle_task_teacher_id_staff_user_id_fk" FOREIGN KEY ("teacher_id") REFERENCES "public"."staff_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle_task" ADD CONSTRAINT "cycle_task_plan_id_training_plan_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."training_plan"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle_task" ADD CONSTRAINT "cycle_task_result_plan_id_training_plan_id_fk" FOREIGN KEY ("result_plan_id") REFERENCES "public"."training_plan"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cycle_task_student_unique" ON "cycle_task" USING btree ("student_id");--> statement-breakpoint
CREATE INDEX "cycle_task_running_idx" ON "cycle_task" USING btree ("updated_at") WHERE "cycle_task"."status" = 'running';
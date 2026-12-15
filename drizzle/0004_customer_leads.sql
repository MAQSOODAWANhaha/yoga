CREATE TABLE "customer_lead" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" uuid NOT NULL,
	"wechat_id" text,
	"source" text,
	"source_detail" text,
	"status" text DEFAULT 'new' NOT NULL,
	"intent_level" text DEFAULT 'medium' NOT NULL,
	"interest_goals" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"next_follow_up_at" timestamp with time zone,
	"last_follow_up_at" timestamp with time zone,
	"lost_reason" text,
	"lost_note" text,
	"converted_at" timestamp with time zone,
	"lost_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_lead_student_unique" UNIQUE("student_id")
);
--> statement-breakpoint
CREATE TABLE "lead_follow_up" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"author_id" text NOT NULL,
	"channel" text NOT NULL,
	"content" text NOT NULL,
	"status_after" text,
	"intent_after" text,
	"next_follow_up_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "student" ADD COLUMN "customer_stage" text DEFAULT 'member' NOT NULL;--> statement-breakpoint
ALTER TABLE "student" ADD COLUMN "converted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customer_lead" ADD CONSTRAINT "customer_lead_student_id_student_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."student"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_follow_up" ADD CONSTRAINT "lead_follow_up_lead_id_customer_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."customer_lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_follow_up" ADD CONSTRAINT "lead_follow_up_author_id_staff_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."staff_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_lead_status_next_idx" ON "customer_lead" USING btree ("status","next_follow_up_at");--> statement-breakpoint
CREATE INDEX "customer_lead_source_idx" ON "customer_lead" USING btree ("source");--> statement-breakpoint
CREATE INDEX "lead_follow_up_lead_created_idx" ON "lead_follow_up" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE INDEX "student_owner_stage_idx" ON "student" USING btree ("owner_id","customer_stage");
ALTER TABLE "staff_user" ADD COLUMN "login_alias" text;--> statement-breakpoint
ALTER TABLE "staff_user" ADD CONSTRAINT "staff_user_login_alias_unique" UNIQUE("login_alias");
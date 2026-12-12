ALTER TABLE "assessment" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
-- Keep publication and photo permissions independent of the lifetime of a plan.
UPDATE assessment a SET published_at = first_published.at
FROM (
  SELECT assessment_id, student_id, min(coalesce(published_at, created_at)) AS at
  FROM training_plan WHERE status = 'published' GROUP BY assessment_id, student_id
) first_published
WHERE a.id = first_published.assessment_id AND a.student_id = first_published.student_id;
--> statement-breakpoint
-- Keep the active plan and the most advanced usable draft. Never revive a draft
-- for an earlier stage, or one invalidated by edits to an assessment.
CREATE TEMP TABLE retiring_plans ON COMMIT DROP AS
WITH current_plan AS (
  SELECT DISTINCT ON (student_id) id, student_id, stage
  FROM training_plan WHERE status = 'published'
  ORDER BY student_id, stage DESC, coalesce(published_at, created_at) DESC, created_at DESC, id DESC
), current_draft AS (
  SELECT DISTINCT ON (p.student_id) p.id
  FROM training_plan p JOIN assessment a ON a.id = p.assessment_id
  LEFT JOIN current_plan c ON c.student_id = p.student_id
  WHERE p.status = 'draft' AND a.analysis_result IS NOT NULL
    AND (c.stage IS NULL OR p.stage >= c.stage)
    AND NOT EXISTS (
      SELECT 1 FROM assessment pending JOIN assessment_task t ON pending.latest_task_id = t.id
      WHERE pending.student_id = p.student_id AND pending.id <> p.assessment_id
        AND t.status IN ('queued', 'running') AND t.input_snapshot->>'kind' IS DISTINCT FROM 'schedule'
    )
  ORDER BY p.student_id, p.stage DESC, p.created_at DESC, p.id DESC
)
SELECT id, student_id, assessment_id FROM training_plan
WHERE id NOT IN (SELECT id FROM current_plan UNION ALL SELECT id FROM current_draft);
--> statement-breakpoint
UPDATE record_comment c SET target_type = 'assessment', target_id = p.assessment_id
FROM retiring_plans p WHERE c.student_id = p.student_id AND c.target_type = 'plan' AND c.target_id = p.id;
--> statement-breakpoint
DELETE FROM training_progress WHERE plan_id IN (SELECT id FROM retiring_plans);
--> statement-breakpoint
DELETE FROM training_plan WHERE id IN (SELECT id FROM retiring_plans);
--> statement-breakpoint
UPDATE assessment_task SET status = 'failed', error_message = '逐节排课已停用，请在报告中重新生成方案。', updated_at = now()
WHERE input_snapshot->>'kind' = 'schedule' AND status IN ('queued', 'running');
--> statement-breakpoint
UPDATE assessment_task SET input_snapshot = input_snapshot - 'source_plan' - 'plan'
WHERE status NOT IN ('queued', 'running') AND (input_snapshot ? 'source_plan' OR input_snapshot ? 'plan');
--> statement-breakpoint
DROP INDEX "plan_draft_per_assessment";--> statement-breakpoint
CREATE UNIQUE INDEX "plan_student_status_unique" ON "training_plan" USING btree ("student_id","status");

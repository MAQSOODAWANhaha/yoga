import type { BodyReportMetrics } from "./assessment-metrics";

export type StudentDirectoryStatus = "training" | "pending-plan" | "pending-capture" | "reassess" | "archived";

export type StudentTrainingProgress = {
  completed_sessions: number;
  total_sessions: number;
};

export type PendingAssessmentState = {
  id: string;
  kind: "initial" | "review";
  photo_count: number;
  task_status: "queued" | "running" | "failed" | null;
};

export type StudentDirectoryEntry = {
  id: string;
  name: string;
  teacher_id: string;
  teacher_name: string;
  created_at: string;
  body: BodyReportMetrics | null;
  phone_last4: string | null;
  phone_display: string | null;
  issues: string[];
  status: StudentDirectoryStatus;
  recent_assessment: { id: string; created_at: string } | null;
  pending_assessment_id: string | null;
  pending_assessment: PendingAssessmentState | null;
  plan_id: string | null;
  progress: StudentTrainingProgress | null;
  comment_count: number;
};

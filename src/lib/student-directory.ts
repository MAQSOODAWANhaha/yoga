import type { BodyReportMetrics } from "./assessment-metrics";

export type StudentDirectoryStatus = "training" | "pending-plan" | "pending-capture" | "reassess" | "archived";

export type StudentTrainingProgress = {
  completed: number;
  total: number;
};

export type StudentDirectoryEntry = {
  id: string;
  name: string;
  teacherId: string;
  teacherName: string;
  createdAt: string;
  body: BodyReportMetrics | null;
  phoneLast4: string | null;
  phoneDisplay: string | null;
  issues: string[];
  status: StudentDirectoryStatus;
  recentAssessment: { id: string; createdAt: string } | null;
  pendingAssessmentId: string | null;
  planId: string | null;
  progress: StudentTrainingProgress | null;
  commentCount: number;
};

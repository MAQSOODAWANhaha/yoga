"use client";

import { ArrowLeft, ArrowRight, CalendarDays, ChevronDown, ClipboardList, Eye, Link2, ScanLine } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { Assessment, Plan, StudentDetail } from "@/lib/contracts";
import { useStaffAccount } from "@/components/staff/account";
import { AssessmentEditor } from "@/components/staff/assessment-editor";
import { PlanEditor } from "@/components/staff/plan-editor";
import { SharePanel } from "@/components/staff/share-panel";
import { errorMessage, request, send } from "@/components/staff/request";
import { Button, DateText, Empty, Feedback, Panel, formatDate } from "@/components/staff/ui";
import styles from "./dossier.module.css";

const tabs = [
  { id: "assessment", label: "初评与复测", icon: ScanLine },
  { id: "plan", label: "阶段计划", icon: ClipboardList },
  { id: "share", label: "学生分享", icon: Link2 },
] as const;

function mostRecentPlan(plans: Plan[]) {
  return plans
    .filter((plan) => plan.status === "published")
    .sort((a, b) => b.stage - a.stage ||
      (b.publishedAt ?? b.createdAt).localeCompare(a.publishedAt ?? a.createdAt))[0];
}

function HistorySelect({ label, value, entries, onChange }: {
  label: string;
  value: string;
  entries: { id: string; label: string }[];
  onChange: (id: string) => void;
}) {
  return (
    <label className={styles.history}>
      <span>{label}</span>
      <span className={styles.historyInput}>
        <select value={value} onChange={(event) => onChange(event.target.value)}>
          {entries.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </select>
        <ChevronDown size={15} aria-hidden="true" />
      </span>
    </label>
  );
}

export default function StudentDetailPage({ initialSection = "assessment", initialAssessment = "", initialPlan = "" }: {
  initialSection?: typeof tabs[number]["id"];
  initialAssessment?: string;
  initialPlan?: string;
}) {
  const { id, assessmentId: intakeAssessmentId } = useParams<{ id: string; assessmentId?: string }>();
  const router = useRouter();
  const account = useStaffAccount();
  const teacher = account.role === "teacher";
  const [detail, setDetail] = useState<StudentDetail>();
  const [error, setError] = useState("");
  const [tab, setTab] = useState<typeof tabs[number]["id"]>(initialSection);
  const [assessmentId, setAssessmentId] = useState(initialAssessment);
  const [planId, setPlanId] = useState(initialPlan);
  const [adding, setAdding] = useState(false);

  const reload = useCallback(async (signal?: AbortSignal) => {
    const result = await request<StudentDetail>("/api/students/" + id, { signal });
    if (!signal?.aborted) setDetail(result);
    return result;
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    request<StudentDetail>("/api/students/" + id, { signal: controller.signal })
      .then((result) => setDetail(result))
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [id]);

  const running = Boolean(detail?.assessments.some(({ task }) => task?.status === "running" || task?.status === "queued"));
  const intakeAssessment = detail?.assessments.find((assessment) => assessment.id === intakeAssessmentId);
  const completed = Boolean(intakeAssessment?.result);
  useEffect(() => {
    if (intakeAssessmentId && completed) {
      router.replace(`/workspace/students/${id}/preview?assessment=${intakeAssessmentId}`);
    }
  }, [completed, id, intakeAssessmentId, router]);

  useEffect(() => {
    if (!running) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function tick() {
      try {
        await reload(controller.signal);
      } catch (cause) {
        if (!disposed) setError(errorMessage(cause));
      } finally {
        if (!disposed) timer = setTimeout(tick, 2400);
      }
    }
    timer = setTimeout(tick, 1800);
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [reload, running]);

  async function start(kind: Assessment["kind"]) {
    setAdding(true);
    setError("");
    try {
      const { assessment } = await send<{ assessment: { id: string } }>("/api/students/" + id + "/assessments", "POST", { kind });
      router.push(`/workspace/students/${id}/intake/${assessment.id}`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setAdding(false);
    }
  }

  if (!detail) {
    return (
      <div className={styles.dossier}>
        <Link href="/workspace" className={styles.loadingBack}><ArrowLeft size={16} aria-hidden="true" />返回档案列表</Link>
        {error ? <Feedback message={error} /> : <p role="status" className={styles.loading}>正在加载档案…</p>}
      </div>
    );
  }

  const editable = teacher && detail.student.ownerId === account.id;
  const assessments = detail.assessments.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const plans = detail.plans.slice().sort((a, b) => b.stage - a.stage || b.createdAt.localeCompare(a.createdAt));
  const currentPlan = mostRecentPlan(plans);
  const selectedAssessment = assessments.find((assessment) => assessment.id === assessmentId) ?? assessments[0];
  const selectedPlan = plans.find((plan) => plan.id === planId) ?? plans[0];
  const existingReview = currentPlan && assessments.find((assessment) => assessment.kind === "review" &&
    plans.some((plan) => plan.id === assessment.sourcePlanId && plan.stage === currentPlan.stage));
  const initial = assessments.find((assessment) => assessment.kind === "initial");
  const now = new Date();
  const localDay = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const due = currentPlan?.content.expectedAt;
  const dueReview = due && due <= localDay && !existingReview;
  const hasPreview = assessments.some((assessment) => assessment.result) || plans.length > 0;
  const canStart = editable && (!initial || Boolean(currentPlan && !existingReview));
  const assessmentLabel = currentPlan ? `第 ${currentPlan.stage} 阶段` : initial?.result ? "初评已完成" : "待初评";

  function openPlan(targetId: string) {
    setPlanId(targetId);
    setTab("plan");
  }

  if (intakeAssessmentId) {
    if (!intakeAssessment || completed || !editable) {
      return (
        <div className={styles.dossier}>
          <Link href={`/workspace/students/${id}`} className={styles.loadingBack}><ArrowLeft size={16} aria-hidden="true" />返回学生档案</Link>
          {completed ? <p role="status" className={styles.loading}>分析已完成，正在打开评估报告…</p> :
            <Feedback message={!intakeAssessment ? "评估记录不存在。" : "请由建档老师录入评估资料。"} />}
        </div>
      );
    }
    return (
      <AssessmentEditor
        key={intakeAssessment.id}
        assessment={intakeAssessment}
        assessments={assessments}
        plans={plans}
        comments={detail.comments}
        editable={editable}
        reload={reload}
        onOpenPlan={openPlan}
        studentId={id}
        studentName={detail.student.name}
        standalone
      />
    );
  }

  return (
    <div className={styles.dossier}>
      <header className={styles.mast}>
        <div className={styles.identity}>
          <Link href="/workspace" className={styles.breadcrumb}><ArrowLeft size={15} aria-hidden="true" />学生档案</Link>
          <h1>{detail.student.name}</h1>
          <div className={styles.meta}>
            <span className={styles.stage}>{assessmentLabel}</span>
            {due && <span className={styles.due}><CalendarDays size={14} aria-hidden="true" />预计复测 <DateText value={due} /></span>}
            {dueReview && <span className={styles.dueBadge}>待复测</span>}
          </div>
        </div>
        {(hasPreview || canStart || (editable && selectedAssessment)) && (
          <div className={styles.actions}>
            {hasPreview && (
              <Link href={`/workspace/students/${id}/preview`} className={styles.action}>
                <Eye size={16} aria-hidden="true" />学生端报告预览
              </Link>
            )}
            {canStart && (
              <button type="button" className={`${styles.action} ${styles.primaryAction}`} disabled={adding} onClick={() => start(initial ? "review" : "initial")}>
                {adding ? "正在建立…" : initial ? "开始阶段复测" : "开始初评"}
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            )}
            {editable && existingReview && (
              <button type="button" className={`${styles.action} ${styles.primaryAction}`} onClick={() => {
                if (!existingReview.result) {
                  router.push(`/workspace/students/${id}/intake/${existingReview.id}`);
                  return;
                }
                setAssessmentId(existingReview.id);
                setTab("assessment");
              }}>
                查看本阶段复测<ArrowRight size={15} aria-hidden="true" />
              </button>
            )}
            {editable && selectedAssessment && !selectedAssessment.result && selectedAssessment.id !== existingReview?.id && (
              <Link href={`/workspace/students/${id}/intake/${selectedAssessment.id}`} className={`${styles.action} ${styles.primaryAction}`}>
                {selectedAssessment.kind === "review" ? "继续录入复测" : "继续录入初评"}<ArrowRight size={15} aria-hidden="true" />
              </Link>
            )}
          </div>
        )}
      </header>
      <Feedback message={error} />
      <div className={styles.commandBar}>
        <nav aria-label="档案内容" className={styles.tabs}>
          {tabs.map(({ id: tabId, label, icon: Icon }) => (
            <button type="button" key={tabId} onClick={() => setTab(tabId)} aria-current={tab === tabId ? "page" : undefined}>
              <Icon size={17} aria-hidden="true" />{label}
            </button>
          ))}
        </nav>
        {tab === "assessment" && selectedAssessment && assessments.length > 1 && (
          <HistorySelect label="评估记录" value={selectedAssessment.id} onChange={setAssessmentId} entries={assessments.map((assessment) => ({
            id: assessment.id,
            label: `${assessment.kind === "initial" ? "初评" : "阶段复测"} · ${formatDate(assessment.createdAt)}`,
          }))} />
        )}
        {tab === "plan" && selectedPlan && plans.length > 1 && (
          <HistorySelect label="计划版本" value={selectedPlan.id} onChange={setPlanId} entries={plans.map((plan) => ({
            id: plan.id,
            label: `第 ${plan.stage} 阶段 · ${plan.status === "draft" ? "草案" : "已发布"} · ${formatDate(plan.publishedAt ?? plan.createdAt)}`,
          }))} />
        )}
      </div>
      {tab === "assessment" && (selectedAssessment ? (
        <AssessmentEditor
          key={selectedAssessment.id}
          assessment={selectedAssessment}
          assessments={assessments}
          plans={plans}
          comments={detail.comments}
          editable={editable}
          reload={reload}
          onOpenPlan={openPlan}
          studentId={id}
          studentName={detail.student.name}
        />
      ) : (
        <Panel><Empty title="尚未建立初评" detail="从基础身体资料和正面、背面、侧面照片开始。" /></Panel>
      ))}
      {tab === "plan" && (selectedPlan ? (
        <PlanEditor
          key={selectedPlan.id}
          plan={selectedPlan}
          assessment={assessments.find((assessment) => assessment.id === selectedPlan.assessmentId)}
          comments={detail.comments}
          editable={editable}
          reload={reload}
          onOpenPlan={openPlan}
          studentId={id}
        />
      ) : (
        <Panel><Empty title="暂无计划" detail="完成一次评估后，生成的计划草案会出现在这里。">
          <Button kind="secondary" onClick={() => setTab("assessment")}>返回评估</Button>
        </Empty></Panel>
      ))}
      {tab === "share" && <SharePanel key={id} studentId={id} share={detail.share} editable={editable} reload={reload} />}
    </div>
  );
}

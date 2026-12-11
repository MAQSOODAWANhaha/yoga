"use client";

import {
  ArrowDownUp, ArrowRight, BadgeCheck, ChevronLeft, ChevronRight, ClipboardClock, Camera,
  Dumbbell, FolderOpen, MessageCircle, Pencil, RefreshCw, Search, ShieldCheck, SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { enterDelay } from "@/lib/motion";
import type { Assessment } from "@/lib/contracts";
import type { StudentDirectoryEntry } from "@/lib/student-directory";
import { useStaffAccount } from "@/components/staff/account";
import { errorMessage, request, send } from "@/lib/request";
import { AppCheckbox } from "@/components/ui/input";
import { AppDialog, AppInput, AppSelect, Feedback } from "@/components/staff/ui";
import styles from "@/app/workspace/directory.module.css";
import { CountUp } from "@/components/ui/motion";

const statuses = [
  { id: "all", label: "全部", mobile: "全部" },
  { id: "training", label: "训练进行中", mobile: "训练中" },
  { id: "pending-plan", label: "待设定节数", mobile: "待设定" },
  { id: "pending-capture", label: "待采集体态", mobile: "待采集" },
  { id: "reassess", label: "待复评", mobile: "待复评" },
  { id: "archived", label: "已结课归档", mobile: "已结课" },
] as const;
type Filter = typeof statuses[number]["id"];
type DialogState = { kind: "progress" | "restore" | "profile"; student: StudentDirectoryEntry };
type ActionIcon = "arrow" | "tune" | "refresh" | "camera" | "folder";
type EntryAction =
  | { label: string; icon: ActionIcon; href: string }
  | { label: string; icon: ActionIcon; run: () => void };

const statusLabels = {
  training: "训练进行中",
  "pending-plan": "待设定节数",
  "pending-capture": "待采集体态",
  reassess: "待复评",
  archived: "已结课归档",
};
const bmiLabels = { underweight: "偏低", normal: "正常", overweight: "偏高", obesity: "肥胖范围" };
const numberFormatter = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const dateFormatter = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" });
const formatNumber = (value: number) => numberFormatter.format(value);
const dossierPath = (id: string) => `/workspace/students/${id}`;
const intakePath = (id: string, assessmentId: string) => `${dossierPath(id)}/intake/${assessmentId}`;
const reportPath = ({ id, recent_assessment: recentAssessment }: StudentDirectoryEntry) =>
  `${dossierPath(id)}/preview${recentAssessment ? `?assessment=${recentAssessment.id}` : ""}`;

type PendingPhase = "analyzing" | "failed" | "ready" | "capturing";

function pendingPhase(student: StudentDirectoryEntry): PendingPhase | null {
  const pending = student.pending_assessment;
  if (!pending) return null;
  if (student.status === "pending-capture" && pending.kind !== "initial") return null;
  if (student.status === "reassess" && pending.kind !== "review") return null;
  if (student.status !== "pending-capture" && student.status !== "reassess") return null;
  if (pending.task_status === "queued" || pending.task_status === "running") return "analyzing";
  if (pending.task_status === "failed") return "failed";
  if (pending.photo_count >= 3) return "ready";
  if (pending.photo_count > 0) return "capturing";
  return null;
}

function sectionFilter(section: string | null): Filter {
  return section === "assessment" ? "pending-capture" : section === "plan" ? "pending-plan" : "all";
}

function pageNumbers(current: number, total: number): (number | "ellipsis-left" | "ellipsis-right")[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, "ellipsis-right", total];
  if (current >= total - 3) return [1, "ellipsis-left", total - 4, total - 3, total - 2, total - 1, total];
  return [1, "ellipsis-left", current - 1, current, current + 1, "ellipsis-right", total];
}

function PaginationBar({
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (next: number) => void;
  onPageSizeChange: (next: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, totalPages);
  const start = (current - 1) * pageSize + 1;
  const end = Math.min(current * pageSize, total);
  const items = pageNumbers(current, totalPages);
  return (
    <nav className={styles.pagination} aria-label="分页导航">
      <span className={styles.paginationInfo}>显示第 {start}–{end} 条，共 {total} 条</span>
      <div className={styles.paginationControls}>
        <AppSelect
          ariaLabel="每页显示条数"
          variant="pill"
          value={String(pageSize)}
          onValueChange={(value) => onPageSizeChange(Number(value))}
          options={[
            { value: "10", label: "每页 10 条" },
            { value: "20", label: "每页 20 条" },
            { value: "50", label: "每页 50 条" },
          ]}
        />
        <div className={styles.pageButtons}>
          <button
            type="button"
            className={styles.pageBtn}
            aria-label="上一页"
            disabled={current <= 1}
            onClick={() => onPageChange(current - 1)}
          >
            <ChevronLeft size={14} aria-hidden="true" />
            <span className={styles.desktop}>上一页</span>
          </button>
          {items.map((item) => (
            typeof item === "number" ? (
              <button
                key={item}
                type="button"
                className={styles.pageBtn}
                aria-label={`第 ${item} 页`}
                aria-current={item === current ? "page" : undefined}
                onClick={() => onPageChange(item)}
              >
                {item}
              </button>
            ) : (
              <span key={item} className={styles.pageEllipsis} aria-hidden="true">…</span>
            )
          ))}
          <button
            type="button"
            className={styles.pageBtn}
            aria-label="下一页"
            disabled={current >= totalPages}
            onClick={() => onPageChange(current + 1)}
          >
            <span className={styles.desktop}>下一页</span>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </nav>
  );
}

function getStudents(signal?: AbortSignal) {
  return request<{ students: StudentDirectoryEntry[] }>("/api/students", { signal });
}

function EvaluationDate({ date }: { date: string | undefined }) {
  return date ? <time className={styles.inlineDate} dateTime={date}>{dateFormatter.format(new Date(date))}</time> : <span className={styles.muted}>—</span>;
}

function kpiSummary(students: StudentDirectoryEntry[]) {
  const counts: Record<Filter, number> = {
    all: students.length, training: 0, "pending-plan": 0, "pending-capture": 0, reassess: 0, archived: 0,
  };
  const currentMonth = dateFormatter.format(new Date()).slice(0, 7);
  let newCount = 0;
  const rates: number[] = [];
  let commentCount = 0;
  for (const student of students) {
    counts[student.status]++;
    commentCount += student.comment_count;
    const created = dateFormatter.format(new Date(student.created_at));
    if (created.startsWith(currentMonth)) newCount++;
    if (student.status === "training" && student.progress) rates.push(student.progress.completed_sessions / student.progress.total_sessions);
  }
  const averageProgress = rates.length ? Math.round(rates.reduce((sum, rate) => sum + rate, 0) * 100 / rates.length) : null;
  return { counts, newCount, averageProgress, commentCount };
}

function ArchiveSummary({ summary, loading, admin }: { summary: ReturnType<typeof kpiSummary>; loading: boolean; admin: boolean }) {
  const { counts, newCount, averageProgress, commentCount } = summary;
  const cards = [
    { key: "total", label: "在档会员总数", mobile: "在档会员", count: counts.all, detail: `本月新增 +${newCount}`, short: `本月 +${newCount}`, icon: FolderOpen },
    {
      key: "training", label: "训练进行中", mobile: "训练进行中", count: counts.training,
      detail: averageProgress === null ? "完课率待记录" : `平均完课率 ${averageProgress}%`,
      short: averageProgress === null ? "完课率待记录" : `完课 ${averageProgress}%`, icon: Dumbbell,
    },
    {
      key: "followup", label: "待设定节数 / 待复评", mobile: "待设定 / 待复评", count: counts["pending-plan"] + counts.reassess,
      detail: "需教练优先跟进", short: "需跟进", icon: ClipboardClock,
    },
    admin
      ? { key: "archive", label: "累计会员反馈", mobile: "会员反馈", count: commentCount, detail: "含阶段复测反馈", short: "复测反馈", icon: MessageCircle }
      : { key: "archive", label: "已结课归档", mobile: "已结课归档", count: counts.archived, detail: "体态评估达标", short: "已达标", icon: BadgeCheck },
  ];
  return (
    <section className={styles.kpis} aria-label="档案统计概览" aria-busy={loading}>
      {cards.map(({ key, label, mobile, count, detail, short, icon: Icon }, index) => (
        <article className={`${styles.kpi} enter-stagger`} style={enterDelay(index)} key={key} data-tone={key}>
          <div className={styles.kpiHeader}>
            <h2><span className={styles.desktop}>{label}</span><span className={styles.mobile}>{mobile}</span></h2>
            <span className={styles.kpiIcon}><Icon size={16} aria-hidden="true" /></span>
          </div>
          <div className={styles.kpiBody}>
            <strong>{loading ? "—" : <CountUp value={count} onMount />}</strong>
            {!loading && <small><span className={styles.desktop}>{detail}</span><span className={styles.mobile}>{short}</span></small>}
          </div>
        </article>
      ))}
    </section>
  );
}

function bodyReadings(body: StudentDirectoryEntry["body"]) {
  return [body?.height_cm != null && `${formatNumber(body.height_cm)}cm`, body?.weight_kg != null && `${formatNumber(body.weight_kg)}kg`].filter(Boolean);
}

function Member({ student, admin, mobile = false, onStartCapture, onEditProfile }: {
  student: StudentDirectoryEntry;
  admin: boolean;
  mobile?: boolean;
  onStartCapture?: () => void;
  onEditProfile?: () => void;
}) {
  const { body, name, id, phone_display: phoneDisplay, teacher_name: teacherName, pending_assessment_id: pendingAssessmentId, status } = student;
  const needsCapture = !admin && status === "pending-capture";
  const canOpenReport = admin || Boolean(student.recent_assessment);
  const href = needsCapture && pendingAssessmentId ? intakePath(id, pendingAssessmentId) : canOpenReport ? reportPath(student) : undefined;
  const caption = [
    mobile && admin && teacherName,
    !mobile && (body?.gender === "female" ? "女" : body?.gender === "male" ? "男" : ""),
    body?.age != null && `${body.age}岁`,
    ...(mobile ? [...bodyReadings(body), body?.bmi && `BMI ${formatNumber(body.bmi.value)}`] : [admin && body?.bmi ? `BMI ${formatNumber(body.bmi.value)}` : phoneDisplay]),
  ].filter(Boolean).join(" · ");
  return (
    <div className={styles.member}>
      <span aria-hidden="true" className={styles.avatar}>{Array.from(name.trim())[0]}</span>
      <div className={styles.memberText}>
        <span className={`${styles.memberName} inline-flex items-center gap-1`}>
          {needsCapture && !pendingAssessmentId && onStartCapture ? (
            <button type="button" onClick={onStartCapture}>{name}</button>
          ) : href ? (
            <Link href={href}>{name}</Link>
          ) : (
            <span>{name}</span>
          )}
          {onEditProfile && (
            <button
              type="button"
              aria-label={`编辑${name}资料`}
              onClick={onEditProfile}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-outline transition-colors hover:bg-primary-soft hover:text-primary"
            >
              <Pencil size={12} aria-hidden="true" />
            </button>
          )}
        </span>
        {caption && <span className={styles.memberCaption}>{caption}</span>}
      </div>
    </div>
  );
}

function Metrics({ body }: { body: StudentDirectoryEntry["body"] }) {
  const numbers = bodyReadings(body);
  if (!numbers.length && !body?.bmi) return <span className={styles.muted}>—</span>;
  return (
    <div className={styles.bodyCell}>
      {numbers.length > 0 && <span>{numbers.join(" · ")}</span>}
      {body?.bmi && <span className={styles.bmi} data-category={body.bmi.category}>BMI {formatNumber(body.bmi.value)}（{bmiLabels[body.bmi.category]}）</span>}
    </div>
  );
}

function Issues({ student, mobile = false }: { student: StudentDirectoryEntry; mobile?: boolean }) {
  if (!student.issues.length) {
    if (mobile) return null;
    if (student.status === "archived") return <span className={styles.achievedBadge}>体态对称 · 已达标</span>;
    if (student.status === "pending-capture") {
      const phase = pendingPhase(student);
      const text = phase === "analyzing" ? "三视角照片已齐 · AI 正在分析" :
        phase === "failed" ? "AI 分析未完成 · 请重新生成" :
          phase === "ready" ? "三视角照片已齐 · 待发起分析" :
            phase === "capturing" ? `已上传 ${student.pending_assessment?.photo_count ?? 0}/3 张站姿照片` :
              "待上传正/背/侧站姿照片";
      return <span className={styles.muted}>{text}</span>;
    }
    return <span className={styles.muted}>—</span>;
  }
  return <ul className={styles.issues} aria-label="核心体态问题">{student.issues.map((issue) => <li key={issue} title={issue}>{issue}</li>)}</ul>;
}

function StatusBadge({ student, onRestore }: { student: StudentDirectoryEntry; onRestore?: () => void }) {
  const phase = pendingPhase(student);
  const label = student.status === "pending-capture"
    ? (phase === "analyzing" ? "AI 分析中" : phase === "failed" ? "分析失败" : phase === "ready" ? "待生成评估" : statusLabels["pending-capture"])
    : student.status === "reassess" && student.pending_assessment?.kind === "review"
      ? (phase === "analyzing" ? "复评分析中" : phase === "failed" ? "复评失败" : phase === "ready" ? "待生成复评" : statusLabels.reassess)
      : statusLabels[student.status];
  return onRestore && student.status === "archived"
    ? <button type="button" className={styles.badge} onClick={onRestore} aria-label={`恢复${student.name}档案`}>{label}</button>
    : <span className={styles.badge}>{label}</span>;
}

function Progress({ student, onEdit, mobile = false }: { student: StudentDirectoryEntry; onEdit?: () => void; mobile?: boolean }) {
  const { progress, status, recent_assessment: recentAssessment, name, pending_assessment: pendingAssessment } = student;
  const phase = pendingPhase(student);
  if (!progress) {
    if (mobile && status === "pending-plan" && recentAssessment) {
      return <span className={styles.progressNote}>AI报告已生成 · <EvaluationDate date={recentAssessment.created_at} /></span>;
    }
    let label = "课程进度待记录";
    let tone: string | undefined;
    if (status === "pending-capture") {
      if (phase === "analyzing") {
        label = "AI 评估分析中…";
        tone = "analyzing";
      } else if (phase === "failed") {
        label = "分析中断 · 请重新发起";
        tone = "failed";
      } else if (phase === "ready") {
        label = mobile ? "三视角照片已齐 · 待开始分析" : "照片已采集 · 待开始分析";
        tone = "ready";
      } else if (phase === "capturing") {
        label = `照片采集中（${pendingAssessment?.photo_count ?? 0}/3）`;
      } else {
        label = mobile ? "待上传正/背/侧站姿照片" : "尚未开始分析";
      }
    } else if (status === "pending-plan") {
      label = "AI报告已生成 · 未定节数";
      tone = "ready";
    }
    return (
      <div className={styles.progressEmpty}>
        {onEdit && status === "training" ? <button className={styles.muted} type="button" onClick={onEdit}>{label}</button>
          : <span className={tone ? styles.progressNote : styles.muted} data-tone={tone}>{label}</span>}
        {mobile && recentAssessment && status !== "pending-capture" && <EvaluationDate date={recentAssessment.created_at} />}
      </div>
    );
  }
  if (mobile && (status === "reassess" || status === "archived")) {
    const label = status === "reassess"
      ? (phase === "analyzing"
        ? `已完成 ${progress.completed_sessions} / ${progress.total_sessions} 节 · 复评分析中…`
        : phase === "failed"
          ? `已完成 ${progress.completed_sessions} / ${progress.total_sessions} 节 · 复评失败`
          : `已完成 ${progress.completed_sessions} / ${progress.total_sessions} 节 · 需阶段复评`)
      : `${progress.completed_sessions} / ${progress.total_sessions} 节 · 体态对称已达标`;
    return onEdit ? (
      <button className={styles.progressNote} data-tone={phase === "analyzing" ? "analyzing" : status} type="button" aria-label={`更新${name}的课程进度`} onClick={onEdit}>{label}</button>
    ) : <span className={styles.progressNote} data-tone={phase === "analyzing" ? "analyzing" : status}>{label}</span>;
  }
  const percent = Math.round(progress.completed_sessions / progress.total_sessions * 100);
  const content = (
    <>
      <span className={styles.progressLabel}>
        <span>第 {progress.completed_sessions} / {progress.total_sessions} 节</span>
        {mobile && recentAssessment ? <EvaluationDate date={recentAssessment.created_at} /> : <span className={styles.progressPercent}>{percent}%</span>}
      </span>
      <span className={styles.track} aria-hidden="true" style={{ "--completed": `${percent}%` } as CSSProperties} />
      {!mobile && status === "reassess" && (phase === "analyzing" || phase === "failed") && (
        <span className={styles.progressNote} data-tone={phase}>
          {phase === "analyzing" ? "AI 复评分析中…" : "复评中断 · 请重试"}
        </span>
      )}
    </>
  );
  return onEdit ? (
    <button className={`${styles.progress} ${styles.editProgress}`} type="button" aria-label={`更新${name}的课程进度`} onClick={onEdit}>{content}</button>
  ) : <div className={styles.progress}>{content}</div>;
}

const actionIcons = {
  arrow: ArrowRight,
  tune: SlidersHorizontal,
  refresh: RefreshCw,
  camera: Camera,
  folder: FolderOpen,
} as const;

function RowAction({ action, disabled, feedbackHref, commentCount }: {
  action: EntryAction | null;
  disabled: boolean;
  feedbackHref?: string;
  commentCount?: number;
}) {
  if (!action) return <span className={styles.muted}>待老师采集</span>;
  const Icon = actionIcons[action.icon];
  const label = <>{action.label}<Icon size={14} aria-hidden="true" /></>;
  const primary = "href" in action
    ? <Link className={styles.action} href={action.href}>{label}</Link>
    : <button className={styles.action} type="button" disabled={disabled} onClick={action.run}>{label}</button>;
  if (!feedbackHref || !commentCount) return primary;
  return (
    <div className={styles.actionGroup}>
      {primary}
      <Link className={styles.feedbackLink} href={feedbackHref}>
        <MessageCircle size={12} aria-hidden="true" />{commentCount} 条反馈
      </Link>
    </div>
  );
}

function StudentsDirectory({ initialFilter, initialTeacher }: { initialFilter: Filter; initialTeacher: string }) {
  const account = useStaffAccount();
  const router = useRouter();
  const admin = account.role === "admin";
  const [students, setStudents] = useState<StudentDirectoryEntry[]>();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(initialFilter);
  const [teacherFilter, setTeacherFilter] = useState(initialTeacher);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [modal, setModal] = useState<DialogState>();
  const [clearPhone, setClearPhone] = useState(false);
  const [busyId, setBusyId] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [dialogError, setDialogError] = useState("");

  async function loadStudents() {
    const { students } = await getStudents();
    setStudents(students);
  }

  useEffect(() => {
    const controller = new AbortController();
    void getStudents(controller.signal)
      .then(({ students }) => { if (!controller.signal.aborted) setStudents(students); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setLoadError(errorMessage(cause)); });
    return () => controller.abort();
  }, []);

  const hasAnalyzing = Boolean(students?.some((student) =>
    student.pending_assessment?.task_status === "queued" || student.pending_assessment?.task_status === "running"));

  useEffect(() => {
    if (!hasAnalyzing) return;
    let controller: AbortController | null = null;
    const timer = window.setInterval(() => {
      controller?.abort();
      controller = new AbortController();
      void getStudents(controller.signal)
        .then(({ students: next }) => { if (!controller?.signal.aborted) setStudents(next); })
        .catch(() => {});
    }, 3000);
    return () => {
      window.clearInterval(timer);
      controller?.abort();
    };
  }, [hasAnalyzing]);

  useEffect(() => {
    const reset = () => {
      setFilter("all");
      setQuery("");
      setPage(1);
    };
    window.addEventListener("yoga:reset-directory", reset);
    return () => window.removeEventListener("yoga:reset-directory", reset);
  }, []);

  function open(value: DialogState) {
    setDialogError("");
    setClearPhone(false);
    setModal(value);
  }

  async function openIntake(studentId: string, kind: Assessment["kind"], pendingId?: string | null) {
    const assessmentId = pendingId ?? (await send<{ assessment: { id: string } }>(
      `/api/students/${studentId}/assessments`, "POST", { kind },
    )).assessment.id;
    router.push(intakePath(studentId, assessmentId));
  }

  function guardedStart(student: StudentDirectoryEntry, kind: Assessment["kind"]) {
    setBusyId(student.id);
    setActionError("");
    void openIntake(student.id, kind, student.pending_assessment_id)
      .catch((cause: unknown) => setActionError(errorMessage(cause)))
      .finally(() => setBusyId(undefined));
  }

  async function submitDirectoryChange(event: FormEvent<HTMLFormElement>, student: StudentDirectoryEntry, operation: "progress" | "archive" | "profile") {
    event.preventDefault();
    setSaving(true);
    setDialogError("");
    const values = new FormData(event.currentTarget);
    try {
      if (operation === "progress") {
        const total = Number(values.get("total_sessions"));
        const completed = Number(values.get("completed_sessions"));
        if (completed > total) {
          setDialogError("已完成节数不能大于课程总节数。");
          return;
        }
        await send(`/api/students/${student.id}/progress`, "PATCH", { plan_id: student.plan_id, total_sessions: total, completed_sessions: completed });
      } else if (operation === "profile") {
        const name = String(values.get("name") ?? "").trim();
        const rawPhone = String(values.get("phone") ?? "").trim();
        await send(`/api/students/${student.id}`, "PATCH", {
          name,
          ...(rawPhone ? { phone: rawPhone } : clearPhone ? { phone: null } : {}),
        });
      } else {
        await send(`/api/students/${student.id}/archive`, "PATCH", { archived: student.status !== "archived" });
      }
      await loadStudents();
      setModal(undefined);
    } catch (cause) {
      setDialogError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  function rowAction(student: StudentDirectoryEntry): EntryAction | null {
    if (admin) {
      return { label: "查看报告", icon: "arrow", href: reportPath(student) };
    }
    const phase = pendingPhase(student);
    if (student.status === "pending-capture") {
      if (phase === "analyzing") {
        return { label: busyId === student.id ? "正在打开" : "查看进度", icon: "arrow", run: () => guardedStart(student, "initial") };
      }
      if (phase === "failed") {
        return { label: busyId === student.id ? "正在准备" : "重新评估", icon: "refresh", run: () => guardedStart(student, "initial") };
      }
      if (phase === "ready") {
        return { label: busyId === student.id ? "正在打开" : "继续评估", icon: "arrow", run: () => guardedStart(student, "initial") };
      }
      if (phase === "capturing") {
        return { label: busyId === student.id ? "正在准备" : "继续采集", icon: "camera", run: () => guardedStart(student, "initial") };
      }
      return { label: busyId === student.id ? "正在准备" : "采集照片", icon: "camera", run: () => guardedStart(student, "initial") };
    }
    if (student.status === "reassess") {
      if (phase === "analyzing") {
        return { label: busyId === student.id ? "正在打开" : "查看进度", icon: "arrow", run: () => guardedStart(student, "review") };
      }
      if (phase === "failed") {
        return { label: busyId === student.id ? "正在准备" : "重新复评", icon: "refresh", run: () => guardedStart(student, "review") };
      }
      if (phase === "ready") {
        return { label: busyId === student.id ? "正在打开" : "继续复评", icon: "arrow", run: () => guardedStart(student, "review") };
      }
      if (phase === "capturing") {
        return { label: busyId === student.id ? "正在准备" : "继续复评", icon: "camera", run: () => guardedStart(student, "review") };
      }
      return { label: busyId === student.id ? "正在准备" : "发起复评", icon: "refresh", run: () => guardedStart(student, "review") };
    }
    if (student.status === "pending-plan") {
      return { label: "设定节数", icon: "tune", href: `${reportPath(student)}#report-training` };
    }
    if (student.recent_assessment && student.status !== "archived") {
      return { label: "评估与方案", icon: "arrow", href: reportPath(student) };
    }
    return { label: "查看档案", icon: "folder", href: reportPath(student) };
  }

  const teacherOptions = useMemo(() => {
    const map = new Map<string, { name: string; count: number }>();
    for (const student of students ?? []) {
      const entry = map.get(student.teacher_id);
      if (entry) entry.count += 1;
      else map.set(student.teacher_id, { name: student.teacher_name, count: 1 });
    }
    return [...map.entries()].map(([id, item]) => ({ id, name: item.name, count: item.count }));
  }, [students]);

  const scopedByTeacher = (students ?? []).filter((student) => !admin || !teacherFilter || student.teacher_id === teacherFilter);
  const filtered = scopedByTeacher.filter((student) => {
    if (filter !== "all" && filter !== student.status) return false;
    const search = [student.name, admin && student.teacher_name, student.phone_last4, student.phone_display, ...student.issues].filter(Boolean).join(" ");
    return search.normalize("NFKC").toLowerCase().includes(query.trim().normalize("NFKC").toLowerCase());
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paged = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const summary = kpiSummary(scopedByTeacher);
  const showProgress = (student: StudentDirectoryEntry) =>
    !admin && student.plan_id && student.status !== "archived" ? () => open({ kind: "progress", student }) : undefined;
  const showRestore = (student: StudentDirectoryEntry) =>
    !admin ? () => open({ kind: "restore", student }) : undefined;
  const showEditProfile = (student: StudentDirectoryEntry) =>
    !admin ? () => open({ kind: "profile", student }) : undefined;
  const featuredStudentId = scopedByTeacher.find((student) => student.status === "training")?.id;

  let dialogTitle = "";
  let dialogContent: ReactNode;
  if (modal?.kind === "progress") {
    const { student } = modal;
    const { progress, name } = student;
    dialogTitle = student.status === "pending-plan" ? "设定节数" : "更新课程进度";
    dialogContent = (
      <form className={styles.dialogForm} onSubmit={(event) => {
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        void submitDirectoryChange(event, student, submitter?.getAttribute("data-operation") === "archive" ? "archive" : "progress");
      }}>
        <div className="flex items-center justify-between gap-2">
          <p className="font-medium text-ink">{name}</p>
          <button
            type="button"
            onClick={() => open({ kind: "profile", student })}
            className="text-xs font-medium text-primary hover:underline"
          >
            修改姓名/电话
          </button>
        </div>
        <label>课程总节数<AppInput name="total_sessions" type="number" required min={1} max={120} step={1} defaultValue={progress?.total_sessions ?? ""} autoFocus /></label>
        <label>已完成节数<AppInput name="completed_sessions" type="number" required min={0} max={120} step={1} defaultValue={progress?.completed_sessions ?? 0} /></label>
        <Link className={styles.planLink} href={reportPath(student)}>查看评估与方案<ArrowRight size={14} aria-hidden="true" /></Link>
        <Feedback message={dialogError} />
        <div className={styles.dialogActions}>
          {progress && progress.completed_sessions >= progress.total_sessions && (
            <button className={styles.secondary} type="submit" data-operation="archive" formNoValidate disabled={saving}>结课归档</button>
          )}
          <button className={styles.primary} type="submit" disabled={saving}>保存进度</button>
        </div>
      </form>
    );
  } else if (modal?.kind === "profile") {
    const { student } = modal;
    dialogTitle = "编辑会员资料";
    dialogContent = (
      <form className={styles.dialogForm} onSubmit={(event) => submitDirectoryChange(event, student, "profile")}>
        <label>
          会员姓名
          <AppInput name="name" required maxLength={100} defaultValue={student.name} autoFocus />
        </label>
        <label>
          联系手机号
          <AppInput
            name="phone"
            type="tel"
            maxLength={24}
            defaultValue=""
            disabled={clearPhone}
            placeholder={student.phone_display ? `当前脱敏号：${student.phone_display}（留空则保持不变）` : "选填，7–15 位手机号"}
          />
        </label>
        {student.phone_display && (
          <AppCheckbox
            checked={clearPhone}
            onCheckedChange={(checked) => setClearPhone(Boolean(checked))}
            label="清除当前手机号"
          />
        )}
        <Feedback message={dialogError} />
        <div className={styles.dialogActions}>
          <button className={styles.secondary} type="button" disabled={saving} onClick={() => setModal(undefined)}>取消</button>
          <button className={styles.primary} type="submit" disabled={saving}>{saving ? "正在保存…" : "保存资料"}</button>
        </div>
      </form>
    );
  } else if (modal?.kind === "restore") {
    dialogTitle = "恢复档案";
    dialogContent = (
      <form className={styles.dialogForm} onSubmit={(event) => submitDirectoryChange(event, modal.student, "archive")}>
        <p>将 {modal.student.name} 恢复到当前业务阶段。</p>
        <Feedback message={dialogError} />
        <div className={styles.dialogActions}><button className={styles.primary} type="submit" disabled={saving}>恢复档案</button></div>
      </form>
    );
  }

  return (
    <div className={styles.directory}>
      <div className={styles.intro}>
        <div>
          <h1>{admin ? "全馆学生档案" : "学生档案列表"}</h1>
        </div>
        {admin ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary-soft px-3 py-1 text-xs font-medium text-on-secondary-soft">
            <ShieldCheck size={14} aria-hidden="true" />管理员只读视图
          </span>
        ) : (
          <div className={styles.workflow}><ArrowDownUp size={16} aria-hidden="true" />业务流转：待采集 → 待设定节数 → 训练中 → 待复评 → 已结课</div>
        )}
      </div>
      <ArchiveSummary summary={summary} loading={!students} admin={admin} />
      <Feedback message={loadError || actionError} />
      <section className={styles.records} aria-label="学生档案列表">
        <div className={styles.toolbar}>
          <div className={styles.filters} role="group" aria-label="按业务状态筛选">
            {statuses.map(({ id, label, mobile }) => (
              <button key={id} type="button" data-filter={id} aria-pressed={filter === id} onClick={() => { setFilter(id); setPage(1); }}>
                <span className={styles.desktop}>{label}{students ? ` (${summary.counts[id]})` : ""}</span>
                <span className={styles.mobile}>{mobile}</span>
              </button>
            ))}
          </div>
          <div className={styles.toolbarRight}>
            {admin && teacherOptions.length > 0 && (
              <AppSelect
                ariaLabel="按老师筛选"
                variant="pill"
                value={teacherFilter}
                onValueChange={(next) => { setTeacherFilter(next); setPage(1); }}
                options={[
                  { value: "", label: `全部教练 (${students?.length ?? 0})` },
                  ...teacherOptions.map(({ id, name, count }) => ({ value: id, label: `${name} (${count})` })),
                ]}
              />
            )}
            <div className={styles.search}>
              <AppInput
                type="search"
                variant="pill"
                aria-label="搜索学生"
                leadingIcon={<Search size={16} aria-hidden="true" />}
                value={query}
                onChange={(event) => { setQuery(event.target.value); setPage(1); }}
                placeholder="搜索会员姓名或手机号后4位"
              />
            </div>
          </div>
        </div>
        {!students && !loadError && (
          <div className={styles.loadingRows} role="status">
            <span className="sr-only">正在加载档案…</span>
            {[0, 1, 2, 3].map((row) => <div key={row} aria-hidden="true" className="ui-skeleton" />)}
          </div>
        )}
        {loadError && !students && <div className={styles.empty}><button type="button" className={styles.secondary} onClick={() => {
          setLoadError("");
          void loadStudents().catch((cause: unknown) => setLoadError(errorMessage(cause)));
        }}>重新加载</button></div>}
        {students && !filtered.length && (
          <div className={styles.empty}>
            <FolderOpen size={23} aria-hidden="true" />
            <h2>{query.trim() || filter !== "all" || teacherFilter ? "未找到匹配的会员档案" : "暂无会员档案"}</h2>
            <p>{query.trim() || filter !== "all" || teacherFilter ? "请尝试更换筛选状态或清空搜索关键词。" : "建立会员档案后可录入体态评估。"}</p>
            {!admin && !students.length && !query.trim() && filter === "all" && (
              <Link className={styles.secondary} href="/workspace/assessment/new">建立首份档案</Link>
            )}
          </div>
        )}
        {filtered.length > 0 && (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    {(admin
                      ? ["会员信息", "所属教练", "核心体态问题", "课程进度", "反馈条数", "业务状态", "操作"]
                      : ["会员信息", "身体指标", "核心体态问题", "课程进度", "业务状态", "最近评估", "操作"]
                    ).map((label) => <th scope="col" key={label}>{label}</th>)}
                  </tr>
                </thead>
                <tbody>{paged.map((student) => (
                  <tr key={student.id} className={styles.entry} data-status={student.status} data-phase={pendingPhase(student) ?? undefined} data-featured={student.id === featuredStudentId || undefined}>
                    <td><Member student={student} admin={admin} onStartCapture={() => guardedStart(student, "initial")} onEditProfile={showEditProfile(student)} /></td>
                    <td>{admin ? <span className="font-medium whitespace-nowrap text-ink">{student.teacher_name}</span> : <Metrics body={student.body} />}</td>
                    <td><Issues student={student} /></td>
                    <td><Progress student={student} onEdit={showProgress(student)} /></td>
                    {admin ? (
                      <>
                        <td>
                          {student.comment_count > 0 ? (
                            <Link className={styles.feedbackLink} href={`${reportPath(student)}#report-comments`}>
                              <MessageCircle size={12} aria-hidden="true" />{student.comment_count} 条反馈
                            </Link>
                          ) : <span className={styles.muted}>0 条</span>}
                        </td>
                        <td><StatusBadge student={student} onRestore={showRestore(student)} /></td>
                      </>
                    ) : (
                      <>
                        <td><StatusBadge student={student} onRestore={showRestore(student)} /></td>
                        <td><EvaluationDate date={student.recent_assessment?.created_at} /></td>
                      </>
                    )}
                    <td>
                      <RowAction
                        action={rowAction(student)}
                        disabled={Boolean(busyId)}
                      />
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <section className={styles.cards} aria-label="会员档案卡片列表">{paged.map((student) => (
              <article key={student.id} data-reveal="" className={`${styles.entry} ${styles.card}`} data-status={student.status} data-phase={pendingPhase(student) ?? undefined} data-featured={student.id === featuredStudentId || undefined}>
                <div className={styles.cardHeader}><Member student={student} admin={admin} mobile onStartCapture={() => guardedStart(student, "initial")} onEditProfile={showEditProfile(student)} /><StatusBadge student={student} onRestore={showRestore(student)} /></div>
                <Issues student={student} mobile />
                <div className={styles.cardBottom}>
                  <Progress student={student} onEdit={showProgress(student)} mobile />
                  <RowAction
                    action={rowAction(student)}
                    disabled={Boolean(busyId)}
                    feedbackHref={admin ? `${reportPath(student)}#report-comments` : undefined}
                    commentCount={admin ? student.comment_count : undefined}
                  />
                </div>
              </article>
            ))}</section>
            <PaginationBar
              total={filtered.length}
              page={currentPage}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(next) => { setPageSize(next); setPage(1); }}
            />
          </>
        )}
      </section>

      <AppDialog
        open={Boolean(modal)}
        onOpenChange={(next) => { if (!next && !saving) setModal(undefined); }}
        title={dialogTitle}
        preventClose={saving}
      >
        {dialogContent}
      </AppDialog>
    </div>
  );
}

export function StudentDirectoryView() {
  const params = useSearchParams();
  const filter = sectionFilter(params.get("section"));
  const initialTeacher = params.get("teacher") ?? "";
  return <StudentsDirectory key={`${filter}:${initialTeacher}`} initialFilter={filter} initialTeacher={initialTeacher} />;
}

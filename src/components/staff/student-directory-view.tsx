"use client";

import {
  ArrowDownUp, ArrowRight, BadgeCheck, Camera, ClipboardClock,
  Dumbbell, FolderOpen, MessageCircle, RefreshCw, Search, SlidersHorizontal, X,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { enterDelay } from "@/lib/motion";
import type { Assessment } from "@/lib/contracts";
import type { StudentDirectoryEntry } from "@/lib/student-directory";
import { useStaffAccount } from "@/components/staff/account";
import { errorMessage, request, send } from "@/components/staff/request";
import { Feedback } from "@/components/staff/ui";
import styles from "@/app/workspace/directory.module.css";

const statuses = [
  { id: "all", label: "全部", mobile: "全部" },
  { id: "training", label: "训练进行中", mobile: "训练中" },
  { id: "pending-plan", label: "待设定节数", mobile: "待设定" },
  { id: "pending-capture", label: "待采集体态", mobile: "待采集" },
  { id: "reassess", label: "待复评", mobile: "待复评" },
  { id: "archived", label: "已结课归档", mobile: "已结课" },
] as const;
type Filter = typeof statuses[number]["id"];
type DialogState = { kind: "progress" | "restore"; student: StudentDirectoryEntry };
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
const reportPath = ({ id, recentAssessment }: StudentDirectoryEntry) =>
  `${dossierPath(id)}/preview${recentAssessment ? `?assessment=${recentAssessment.id}` : ""}`;

function sectionFilter(section: string | null): Filter {
  return section === "assessment" ? "pending-capture" : section === "plan" ? "pending-plan" : "all";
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
  for (const student of students) {
    counts[student.status]++;
    const created = dateFormatter.format(new Date(student.createdAt));
    if (created.startsWith(currentMonth)) newCount++;
    if (student.status === "training" && student.progress) rates.push(student.progress.completed / student.progress.total);
  }
  const averageProgress = rates.length ? Math.round(rates.reduce((sum, rate) => sum + rate, 0) * 100 / rates.length) : null;
  return { counts, newCount, averageProgress };
}

function ArchiveSummary({ summary, loading }: { summary: ReturnType<typeof kpiSummary>; loading: boolean }) {
  const { counts, newCount, averageProgress } = summary;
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
    { key: "archive", label: "已结课归档", mobile: "已结课归档", count: counts.archived, detail: "体态评估达标", short: "已达标", icon: BadgeCheck },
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
            <strong>{loading ? "—" : count}</strong>
            {!loading && <small><span className={styles.desktop}>{detail}</span><span className={styles.mobile}>{short}</span></small>}
          </div>
        </article>
      ))}
    </section>
  );
}

function bodyReadings(body: StudentDirectoryEntry["body"]) {
  return [body?.heightCm != null && `${formatNumber(body.heightCm)}cm`, body?.weightKg != null && `${formatNumber(body.weightKg)}kg`].filter(Boolean);
}

function Member({ student, admin, mobile = false, onStartCapture }: {
  student: StudentDirectoryEntry;
  admin: boolean;
  mobile?: boolean;
  onStartCapture?: () => void;
}) {
  const { body, name, id, phoneDisplay, teacherName, pendingAssessmentId, status } = student;
  const needsCapture = !admin && status === "pending-capture";
  const canOpenReport = admin || Boolean(student.recentAssessment);
  const href = needsCapture && pendingAssessmentId ? intakePath(id, pendingAssessmentId) : canOpenReport ? reportPath(student) : undefined;
  const caption = [
    admin && teacherName,
    !mobile && (body?.gender === "female" ? "女" : body?.gender === "male" ? "男" : ""),
    body?.age != null && `${body.age}岁`,
    ...(mobile ? [...bodyReadings(body), body?.bmi && `BMI ${formatNumber(body.bmi.value)}`] : [phoneDisplay]),
  ].filter(Boolean).join(" · ");
  return (
    <div className={styles.member}>
      <span aria-hidden="true" className={styles.avatar}>{Array.from(name.trim())[0]}</span>
      <div className={styles.memberText}>
        <span className={styles.memberName}>
          {needsCapture && !pendingAssessmentId && onStartCapture ? (
            <button type="button" onClick={onStartCapture}>{name}</button>
          ) : href ? (
            <Link href={href}>{name}</Link>
          ) : (
            <span>{name}</span>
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
    return <span className={styles.muted}>{student.status === "pending-capture" ? "待上传正/背/侧站姿照片" : "—"}</span>;
  }
  return <ul className={styles.issues} aria-label="核心体态问题">{student.issues.map((issue) => <li key={issue} title={issue}>{issue}</li>)}</ul>;
}

function StatusBadge({ student, onRestore }: { student: StudentDirectoryEntry; onRestore?: () => void }) {
  const label = statusLabels[student.status];
  return onRestore && student.status === "archived"
    ? <button type="button" className={styles.badge} onClick={onRestore} aria-label={`恢复${student.name}档案`}>{label}</button>
    : <span className={styles.badge}>{label}</span>;
}

function Progress({ student, onEdit, mobile = false }: { student: StudentDirectoryEntry; onEdit?: () => void; mobile?: boolean }) {
  const { progress, status, recentAssessment, name } = student;
  if (!progress) {
    if (mobile && status === "pending-plan" && recentAssessment) {
      return <span className={styles.progressNote}>AI报告已生成 · <EvaluationDate date={recentAssessment.createdAt} /></span>;
    }
    const label = status === "pending-capture" ? (mobile ? "待上传正/背/侧站姿照片" : "尚未开始分析") :
      status === "pending-plan" ? "AI报告已生成 · 未定节数" : "课程进度待记录";
    return (
      <div className={styles.progressEmpty}>
        {onEdit && status === "training" ? <button className={styles.muted} type="button" onClick={onEdit}>{label}</button>
          : <span className={status === "pending-plan" ? styles.progressNote : styles.muted}>{label}</span>}
        {mobile && recentAssessment && status !== "pending-capture" && <EvaluationDate date={recentAssessment.createdAt} />}
      </div>
    );
  }
  if (mobile && (status === "reassess" || status === "archived")) {
    const label = status === "reassess"
      ? `已完成 ${progress.completed} / ${progress.total} 节 · 需阶段复评`
      : `${progress.completed} / ${progress.total} 节 · 体态对称已达标`;
    return onEdit ? (
      <button className={styles.progressNote} data-tone={status} type="button" aria-label={`更新${name}的课程进度`} onClick={onEdit}>{label}</button>
    ) : <span className={styles.progressNote} data-tone={status}>{label}</span>;
  }
  const percent = Math.round(progress.completed / progress.total * 100);
  const content = (
    <>
      <span className={styles.progressLabel}>
        <span>第 {progress.completed} / {progress.total} 节</span>
        {mobile && recentAssessment ? <EvaluationDate date={recentAssessment.createdAt} /> : <span className={styles.progressPercent}>{percent}%</span>}
      </span>
      <span className={styles.track} aria-hidden="true" style={{ "--completed": `${percent}%` } as CSSProperties} />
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
  const [modal, setModal] = useState<DialogState>();
  const [busyId, setBusyId] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [dialogError, setDialogError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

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

  useEffect(() => {
    if (modal && !dialog.current?.open) dialog.current?.showModal();
  }, [modal]);

  useEffect(() => {
    const reset = () => {
      setFilter("all");
      setQuery("");
    };
    window.addEventListener("yoga:reset-directory", reset);
    return () => window.removeEventListener("yoga:reset-directory", reset);
  }, []);

  function open(value: DialogState) {
    setDialogError("");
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
    void openIntake(student.id, kind, student.pendingAssessmentId)
      .catch((cause: unknown) => setActionError(errorMessage(cause)))
      .finally(() => setBusyId(undefined));
  }

  async function submitDirectoryChange(event: FormEvent<HTMLFormElement>, student: StudentDirectoryEntry, operation: "progress" | "archive") {
    event.preventDefault();
    setSaving(true);
    setDialogError("");
    const values = new FormData(event.currentTarget);
    try {
      if (operation === "progress") {
        const total = Number(values.get("total"));
        const completed = Number(values.get("completed"));
        if (completed > total) {
          setDialogError("已完成节数不能大于课程总节数。");
          return;
        }
        await send(`/api/students/${student.id}/progress`, "PATCH", { planId: student.planId, total, completed });
      } else {
        await send(`/api/students/${student.id}/archive`, "PATCH", { archived: student.status !== "archived" });
      }
      await loadStudents();
      dialog.current?.close();
    } catch (cause) {
      setDialogError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  function rowAction(student: StudentDirectoryEntry): EntryAction | null {
    if (admin) {
      return student.recentAssessment || student.commentCount > 0
        ? { label: "评估与反馈", icon: "folder", href: reportPath(student) }
        : { label: "查看档案", icon: "folder", href: reportPath(student) };
    }
    if (student.status === "pending-capture") {
      return { label: busyId === student.id ? "正在准备" : "采集照片", icon: "camera", run: () => guardedStart(student, "initial") };
    }
    if (student.status === "reassess") {
      return { label: busyId === student.id ? "正在准备" : "发起复评", icon: "refresh", run: () => guardedStart(student, "review") };
    }
    if (student.status === "pending-plan") {
      return { label: "设定节数", icon: "tune", href: `${reportPath(student)}#report-training` };
    }
    if (student.recentAssessment && student.status !== "archived") {
      return { label: "评估与方案", icon: "arrow", href: reportPath(student) };
    }
    return { label: "查看档案", icon: "folder", href: reportPath(student) };
  }

  const teacherOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const student of students ?? []) {
      if (!map.has(student.teacherId)) map.set(student.teacherId, student.teacherName);
    }
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [students]);

  const scopedByTeacher = (students ?? []).filter((student) => !admin || !teacherFilter || student.teacherId === teacherFilter);
  const filtered = scopedByTeacher.filter((student) => {
    if (filter !== "all" && filter !== student.status) return false;
    const search = [student.name, admin && student.teacherName, student.phoneLast4, student.phoneDisplay, ...student.issues].filter(Boolean).join(" ");
    return search.normalize("NFKC").toLowerCase().includes(query.trim().normalize("NFKC").toLowerCase());
  });
  const summary = kpiSummary(scopedByTeacher);
  const showProgress = (student: StudentDirectoryEntry) =>
    !admin && student.planId && student.status !== "archived" ? () => open({ kind: "progress", student }) : undefined;
  const showRestore = (student: StudentDirectoryEntry) =>
    !admin ? () => open({ kind: "restore", student }) : undefined;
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
        <p>{name}</p>
        <label>课程总节数<input name="total" type="number" required min={1} max={120} step={1} defaultValue={progress?.total ?? ""} autoFocus /></label>
        <label>已完成节数<input name="completed" type="number" required min={0} max={120} step={1} defaultValue={progress?.completed ?? 0} /></label>
        <Link className={styles.planLink} href={reportPath(student)}>查看评估与方案<ArrowRight size={14} aria-hidden="true" /></Link>
        <Feedback message={dialogError} />
        <div className={styles.dialogActions}>
          {progress && progress.completed >= progress.total && (
            <button className={styles.secondary} type="submit" data-operation="archive" formNoValidate disabled={saving}>结课归档</button>
          )}
          <button className={styles.primary} type="submit" disabled={saving}>保存进度</button>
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
          <p>{admin ? "管理员只读查看全馆会员评估档案、课程进度与报告记录。" : "集中管理已建档会员的体态评估报告、训练周期进度与阶段复评提醒。"}</p>
        </div>
        <div className={styles.workflow}><ArrowDownUp size={16} aria-hidden="true" />业务流转：待采集 → 待设定节数 → 训练中 → 待复评 → 已结课</div>
      </div>
      <ArchiveSummary summary={summary} loading={!students} />
      <Feedback message={loadError || actionError} />
      <section className={styles.records} aria-label="学生档案列表">
        <div className={styles.toolbar}>
          <div className={styles.filters} role="group" aria-label="按业务状态筛选">
            {statuses.map(({ id, label, mobile }) => (
              <button key={id} type="button" data-filter={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
                <span className={styles.desktop}>{label}{students ? ` (${summary.counts[id]})` : ""}</span>
                <span className={styles.mobile}>{mobile}</span>
              </button>
            ))}
          </div>
          <div className={styles.toolbarRight}>
            {admin && teacherOptions.length > 0 && (
              <select
                aria-label="按老师筛选"
                className={styles.teacherSelect}
                value={teacherFilter}
                onChange={(event) => setTeacherFilter(event.target.value)}
              >
                <option value="">全部教练</option>
                {teacherOptions.map(({ id, name }) => (
                  <option key={id} value={id}>{name}</option>
                ))}
              </select>
            )}
            <label className={styles.search}>
              <Search size={16} aria-hidden="true" />
              <input type="search" aria-label="搜索学生" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索会员姓名或手机号后4位" />
            </label>
          </div>
        </div>
        {!students && !loadError && <div className={styles.empty} role="status"><p>正在加载档案…</p></div>}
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
                <thead><tr>{["会员信息", "身体指标", "核心体态问题", "课程进度", "业务状态", "最近评估", "操作"].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
                <tbody>{filtered.map((student, index) => (
                  <tr key={student.id} className={`${styles.entry} enter-stagger`} style={enterDelay(index + 4)} data-status={student.status} data-featured={student.id === featuredStudentId || undefined}>
                    <td><Member student={student} admin={admin} onStartCapture={() => guardedStart(student, "initial")} /></td>
                    <td><Metrics body={student.body} /></td>
                    <td><Issues student={student} /></td>
                    <td><Progress student={student} onEdit={showProgress(student)} /></td>
                    <td><StatusBadge student={student} onRestore={showRestore(student)} /></td>
                    <td><EvaluationDate date={student.recentAssessment?.createdAt} /></td>
                    <td>
                      <RowAction
                        action={rowAction(student)}
                        disabled={Boolean(busyId)}
                        feedbackHref={admin ? `${reportPath(student)}#report-comments` : undefined}
                        commentCount={admin ? student.commentCount : undefined}
                      />
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <section className={styles.cards} aria-label="会员档案卡片列表">{filtered.map((student, index) => (
              <article key={student.id} className={`${styles.entry} ${styles.card} enter-stagger`} style={enterDelay(index + 4)} data-status={student.status} data-featured={student.id === featuredStudentId || undefined}>
                <div className={styles.cardHeader}><Member student={student} admin={admin} mobile onStartCapture={() => guardedStart(student, "initial")} /><StatusBadge student={student} onRestore={showRestore(student)} /></div>
                <Issues student={student} mobile />
                <div className={styles.cardBottom}>
                  <Progress student={student} onEdit={showProgress(student)} mobile />
                  <RowAction
                    action={rowAction(student)}
                    disabled={Boolean(busyId)}
                    feedbackHref={admin ? `${reportPath(student)}#report-comments` : undefined}
                    commentCount={admin ? student.commentCount : undefined}
                  />
                </div>
              </article>
            ))}</section>
          </>
        )}
      </section>

      <dialog ref={dialog} className={styles.dialog} aria-labelledby="directory-dialog-title"
        onClose={() => { setModal(undefined); setDialogError(""); }}
        onCancel={(event) => { if (saving) event.preventDefault(); }}
      >
        {modal && <>
          <header>
            <h2 id="directory-dialog-title">{dialogTitle}</h2>
            <button type="button" aria-label="关闭" disabled={saving} onClick={() => dialog.current?.close()}><X size={18} aria-hidden="true" /></button>
          </header>
          {dialogContent}
        </>}
      </dialog>
    </div>
  );
}

export function StudentDirectoryView() {
  const params = useSearchParams();
  const filter = sectionFilter(params.get("section"));
  const initialTeacher = params.get("teacher") ?? "";
  return <StudentsDirectory key={`${filter}:${initialTeacher}`} initialFilter={filter} initialTeacher={initialTeacher} />;
}

"use client";

import {
  Accessibility, ArrowDownUp, ArrowRight, BadgeCheck, ClipboardClock,
  Dumbbell, FolderOpen, LogOut, Plus, Search, Settings, UserRound,
  UserRoundCog, UsersRound, X,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import type { Assessment, Student } from "@/lib/contracts";
import type { StudentDirectoryEntry } from "@/lib/student-directory";
import { useStaffAccount } from "@/components/staff/account";
import { errorMessage, request, send } from "@/components/staff/request";
import { StudioWorkspaceBar } from "@/components/staff/studio-workspace-bar";
import { Feedback } from "@/components/staff/ui";
import styles from "./directory.module.css";

const statuses = [
  { id: "all", label: "全部", mobile: "全部" },
  { id: "training", label: "训练进行中", mobile: "训练中" },
  { id: "pending-plan", label: "待设定节数", mobile: "待设定" },
  { id: "pending-capture", label: "待采集体态", mobile: "待采集" },
  { id: "reassess", label: "待复评", mobile: "待复评" },
  { id: "archived", label: "已结课归档", mobile: "已结课" },
] as const;
type Filter = typeof statuses[number]["id"];
type DialogState =
  | { kind: "create" | "profile" }
  | { kind: "progress" | "restore"; student: StudentDirectoryEntry };
type EntryAction = { label: string; href: string } | { label: string; run: () => void };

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
    { key: "training", label: "训练进行中", mobile: "训练进行中", count: counts.training,
      detail: averageProgress === null ? "完课率待记录" : `平均完课率 ${averageProgress}%`,
      short: averageProgress === null ? "完课率待记录" : `完课 ${averageProgress}%`, icon: Dumbbell },
    { key: "followup", label: "待设定节数 / 待复评", mobile: "待设定 / 待复评", count: counts["pending-plan"] + counts.reassess,
      detail: "需教练优先跟进", short: "需跟进", icon: ClipboardClock },
    { key: "archive", label: "已结课归档", mobile: "已结课归档", count: counts.archived, detail: "已归档", short: "已归档", icon: BadgeCheck },
  ];
  return (
    <section className={styles.kpis} aria-label="档案统计概览" aria-busy={loading}>
      {cards.map(({ key, label, mobile, count, detail, short, icon: Icon }) => (
        <article className={styles.kpi} key={key} data-tone={key}>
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

function Member({ student, admin, mobile = false }: { student: StudentDirectoryEntry; admin: boolean; mobile?: boolean }) {
  const { body, name, id, phoneDisplay, teacherName, pendingAssessmentId, status } = student;
  const href = !admin && status === "pending-capture" && pendingAssessmentId
    ? intakePath(id, pendingAssessmentId) : reportPath(student);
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
        <span className={styles.memberName}><Link href={href}>{name}</Link></span>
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
    return mobile ? null : <span className={styles.muted}>{student.status === "pending-capture" ? "待上传正、背、侧站姿照片" : "—"}</span>;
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
    const label = status === "pending-capture" ? mobile ? "待上传正、背、侧站姿照片" : "尚未开始分析" :
      status === "pending-plan" ? "AI报告已生成 · 未定节数" : "课程进度待记录";
    return (
      <div className={styles.progressEmpty}>
        {onEdit && status === "training" ? <button className={styles.muted} type="button" onClick={onEdit}>{label}</button> : <span className={styles.muted}>{label}</span>}
        {mobile && recentAssessment && <EvaluationDate date={recentAssessment.createdAt} />}
      </div>
    );
  }
  if (mobile && (status === "reassess" || status === "archived")) {
    const label = `${progress.completed} / ${progress.total} 节 · ${status === "reassess" ? "需阶段复评" : "已归档"}`;
    return onEdit ? (
      <button className={styles.progressNote} data-tone={status} type="button" aria-label={`更新${name}的课程进度`} onClick={onEdit}>{label}</button>
    ) : <span className={styles.progressNote} data-tone={status}>{label}</span>;
  }
  const percent = Math.round(progress.completed / progress.total * 100);
  const content = (
    <>
      <span className={styles.progressLabel}>
        <span>{progress.completed} / {progress.total} 节</span>
        {mobile && recentAssessment ? <EvaluationDate date={recentAssessment.createdAt} /> : <span className={styles.muted}>{percent}%</span>}
      </span>
      <span className={styles.track} aria-hidden="true" style={{ "--completed": `${percent}%` } as CSSProperties} />
    </>
  );
  return onEdit ? (
    <button className={`${styles.progress} ${styles.editProgress}`} type="button" aria-label={`更新${name}的课程进度`} onClick={onEdit}>{content}</button>
  ) : <div className={styles.progress}>{content}</div>;
}

function RowAction({ action, disabled }: { action: EntryAction; disabled: boolean }) {
  const label = <>{action.label}<ArrowRight size={14} aria-hidden="true" /></>;
  return "href" in action
    ? <Link className={styles.action} href={action.href}>{label}</Link>
    : <button className={styles.action} type="button" disabled={disabled} onClick={action.run}>{label}</button>;
}

function StudentsDirectory({ initialFilter }: { initialFilter: Filter }) {
  const account = useStaffAccount();
  const router = useRouter();
  const admin = account.role === "admin";
  const [students, setStudents] = useState<StudentDirectoryEntry[]>();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(initialFilter);
  const [modal, setModal] = useState<DialogState>();
  const [createdId, setCreatedId] = useState<string>();
  const [busyId, setBusyId] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [dialogError, setDialogError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const records = useRef<HTMLElement>(null);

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

  function open(value: DialogState) {
    setCreatedId(undefined);
    setDialogError("");
    setModal(value);
  }

  function showFilter(value: Filter) {
    setFilter(value);
    records.current?.scrollIntoView({ block: "start" });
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

  async function createStudent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setDialogError("");
    const values = new FormData(event.currentTarget);
    let studentId = createdId;
    try {
      if (!studentId) {
        const name = String(values.get("name")).trim();
        const phone = String(values.get("phone") ?? "").trim();
        const { student } = await send<{ student: Student }>("/api/students", "POST", { name, ...(phone ? { phone } : {}) });
        studentId = student.id;
        setCreatedId(studentId);
      }
      await openIntake(studentId, "initial");
    } catch (cause) {
      setDialogError(errorMessage(cause));
      if (studentId) void loadStudents().catch((error: unknown) => setActionError(errorMessage(error)));
    } finally {
      setSaving(false);
    }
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

  async function signOut() {
    setSaving(true);
    setDialogError("");
    try {
      await send("/api/auth/sign-out", "POST", {});
      window.location.replace("/login");
    } catch (cause) {
      setDialogError(errorMessage(cause));
      setSaving(false);
    }
  }

  function rowAction(student: StudentDirectoryEntry): EntryAction {
    if (!admin && student.status === "pending-capture") {
      return { label: busyId === student.id ? "正在准备" : "采集照片", run: () => guardedStart(student, "initial") };
    }
    if (!admin && student.status === "reassess") {
      return { label: busyId === student.id ? "正在准备" : "发起复评", run: () => guardedStart(student, "review") };
    }
    if (!admin && student.status === "pending-plan" && student.planId) {
      return { label: "设定节数", run: () => open({ kind: "progress", student }) };
    }
    if (student.recentAssessment && student.status !== "archived") {
      return { label: "查看报告", href: reportPath(student) };
    }
    return { label: "查看档案", href: reportPath(student) };
  }

  const filtered = (students ?? []).filter((student) => {
    if (filter !== "all" && filter !== student.status) return false;
    const search = [student.name, admin && student.teacherName, student.phoneLast4, student.phoneDisplay, ...student.issues].filter(Boolean).join(" ");
    return search.normalize("NFKC").toLowerCase().includes(query.trim().normalize("NFKC").toLowerCase());
  });
  const summary = kpiSummary(students ?? []);
  const showProgress = (student: StudentDirectoryEntry) =>
    !admin && student.planId && student.status !== "archived" ? () => open({ kind: "progress", student }) : undefined;
  const showRestore = (student: StudentDirectoryEntry) =>
    !admin ? () => open({ kind: "restore", student }) : undefined;
  const featuredStudentId = students?.find((student) => student.status === "training")?.id;
  const createButton = (label: string) => (
    <button className={styles.primary} type="button" onClick={() => open({ kind: "create" })}>
      <Plus size={16} aria-hidden="true" />{label}
    </button>
  );

  let dialogTitle = "";
  let dialogContent: ReactNode;
  if (modal?.kind === "create") {
    dialogTitle = "新建会员评估";
    dialogContent = (
      <form className={styles.dialogForm} onSubmit={createStudent}>
        <label>会员姓名<input name="name" required maxLength={100} autoFocus disabled={saving || Boolean(createdId)} /></label>
        <label>联系手机号（选填）<input name="phone" type="tel" autoComplete="tel" maxLength={24} disabled={saving || Boolean(createdId)} /></label>
        <Feedback message={dialogError} />
        <div className={styles.dialogActions}><button type="submit" className={styles.primary} disabled={saving}>{saving ? "正在创建…" : "开始录入"}</button></div>
      </form>
    );
  } else if (modal?.kind === "profile") {
    dialogTitle = "我的";
    dialogContent = (
      <div className={styles.accountLinks}>
        <div><strong>{account.name}</strong><p className={styles.muted}>{admin ? "管理员" : "老师"}</p></div>
        {admin && <>
          <Link href="/workspace/teachers"><UserRoundCog size={18} aria-hidden="true" />老师账户</Link>
          <Link href="/workspace/settings"><Settings size={18} aria-hidden="true" />服务配置</Link>
        </>}
        <Feedback message={dialogError} />
        <button className={styles.secondary} type="button" onClick={signOut} disabled={saving}><LogOut size={16} aria-hidden="true" />退出登录</button>
      </div>
    );
  } else if (modal?.kind === "progress") {
    const { student } = modal;
    const {
      progress,
      name,
    } = student;
    dialogTitle = student.status === "pending-plan" ? "设定节数" : "更新课程进度";
    dialogContent = (
      <form className={styles.dialogForm} onSubmit={(event) => {
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        void submitDirectoryChange(event, student, submitter?.getAttribute("data-operation") === "archive" ? "archive" : "progress");
      }}>
        <p>{name}</p>
        <label>课程总节数<input name="total" type="number" required min={1} max={120} step={1} defaultValue={progress?.total ?? ""} autoFocus /></label>
        <label>已完成节数<input name="completed" type="number" required min={0} max={120} step={1} defaultValue={progress?.completed ?? 0} /></label>
        <Link className={styles.planLink} href={`${dossierPath(student.id)}/plan?plan=${student.planId}`}>查看训练方案<ArrowRight size={14} aria-hidden="true" /></Link>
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
      <StudioWorkspaceBar account={account} current="students" primary action={!admin && createButton("新建会员评估")}
        onNavigate={(section) => showFilter(sectionFilter(section))}
        onProfile={() => open({ kind: "profile" })}
      />
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <div className={styles.brand}>
            <span className={styles.brandIcon}><Accessibility size={20} aria-hidden="true" /></span>
            <div className={styles.brandText}><h1>学生档案</h1><span>{account.name} · 禅逸瑜伽</span></div>
          </div>
          <div className={styles.headerActions}>{!admin && createButton("新建评估")}</div>
        </div>
      </header>

      <main className={styles.main}>
        <div className={styles.intro}>
          <div><h1>学生档案列表</h1><p>集中管理已建档会员的体态评估报告、训练周期进度与阶段复评提醒。</p></div>
          <div className={styles.workflow}><ArrowDownUp size={16} aria-hidden="true" />业务流转：待采集 → 待设定节数 → 训练中 → 待复评 → 已结课</div>
        </div>
        <ArchiveSummary summary={summary} loading={!students} />
        <Feedback message={loadError || actionError} />
        <section className={styles.records} aria-label="学生档案列表" ref={records}>
          <div className={styles.toolbar}>
            <div className={styles.filters} role="group" aria-label="按业务状态筛选">
              {statuses.map(({ id, label, mobile }) => (
                <button key={id} type="button" data-filter={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
                  <span className={styles.desktop}>{label}{students ? ` (${summary.counts[id]})` : ""}</span>
                  <span className={styles.mobile}>{mobile}</span>
                </button>
              ))}
            </div>
            <label className={styles.search}>
              <Search size={16} aria-hidden="true" />
              <input type="search" aria-label="搜索学生" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索会员姓名或手机号后4位" />
            </label>
          </div>
          {!students && !loadError && <div className={styles.empty} role="status"><p>正在加载档案…</p></div>}
          {loadError && !students && <div className={styles.empty}><button type="button" className={styles.secondary} onClick={() => {
            setLoadError("");
            void loadStudents().catch((cause: unknown) => setLoadError(errorMessage(cause)));
          }}>重新加载</button></div>}
          {students && !filtered.length && (
            <div className={styles.empty}>
              <FolderOpen size={23} aria-hidden="true" />
              <h2>{query.trim() || filter !== "all" ? "未找到匹配的会员档案" : "暂无会员档案"}</h2>
              <p>{query.trim() || filter !== "all" ? "请尝试更换筛选状态或清空搜索关键词。" : "建立会员档案后可录入体态评估。"}</p>
              {!admin && !students.length && !query.trim() && filter === "all" && (
                <button className={styles.secondary} type="button" onClick={() => open({ kind: "create" })}>建立首份档案</button>
              )}
            </div>
          )}
          {filtered.length > 0 && (
            <>
              <table className={styles.table}>
                <thead><tr>{["会员信息", "身体指标", "核心体态问题", "课程进度", "业务状态", "最近评估", "操作"].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
                <tbody>{filtered.map((student) => (
                  <tr key={student.id} className={styles.entry} data-status={student.status} data-featured={student.id === featuredStudentId || undefined}>
                    <td><Member student={student} admin={admin} /></td>
                    <td><Metrics body={student.body} /></td>
                    <td><Issues student={student} /></td>
                    <td><Progress student={student} onEdit={showProgress(student)} /></td>
                    <td><StatusBadge student={student} onRestore={showRestore(student)} /></td>
                    <td><EvaluationDate date={student.recentAssessment?.createdAt} /></td>
                    <td><RowAction action={rowAction(student)} disabled={Boolean(busyId)} /></td>
                  </tr>
                ))}</tbody>
              </table>
              <section className={styles.cards} aria-label="会员档案卡片列表">{filtered.map((student) => (
                <article key={student.id} className={`${styles.entry} ${styles.card}`} data-status={student.status} data-featured={student.id === featuredStudentId || undefined}>
                  <div className={styles.cardHeader}><Member student={student} admin={admin} mobile /><StatusBadge student={student} onRestore={showRestore(student)} /></div>
                  <Issues student={student} mobile />
                  <div className={styles.cardBottom}><Progress student={student} onEdit={showProgress(student)} mobile /><RowAction action={rowAction(student)} disabled={Boolean(busyId)} /></div>
                </article>
              ))}</section>
            </>
          )}
        </section>
      </main>

      <nav className={styles.bottomNav} aria-label="手机端底部导航">
        <button type="button" aria-current="page" onClick={() => showFilter("all")}><UsersRound size={20} aria-hidden="true" />档案</button>
        <button type="button" onClick={() => showFilter("pending-capture")}><Accessibility size={20} aria-hidden="true" />评估</button>
        <button type="button" onClick={() => open({ kind: "profile" })}><UserRound size={20} aria-hidden="true" />我的</button>
      </nav>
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

function DirectoryRoute() {
  const filter = sectionFilter(useSearchParams().get("section"));
  return <StudentsDirectory key={filter} initialFilter={filter} />;
}

export default function StudentsPage() {
  return <Suspense fallback={null}><DirectoryRoute /></Suspense>;
}

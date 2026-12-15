"use client";

import {
  BadgeCheck,
  BellRing,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Plus,
  Search,
  Sparkles,
  UserCheck,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useStaffAccount } from "@/components/staff/account";
import { ConvertMemberDialog, ReassignLeadDialog } from "@/components/staff/lead-action-dialogs";
import { LeadCreateDialog, type TeacherOption } from "@/components/staff/lead-create-dialog";
import { LeadDrawer } from "@/components/staff/lead-drawer";
import { PaginationBar, pageSlice } from "@/components/staff/pagination-bar";
import { AppInput, AppSelect, Feedback } from "@/components/staff/ui";
import { CountUp } from "@/components/ui/motion";
import {
  isLeadActiveStatus,
  leadFollowUpChannelLabels,
  leadIntentLabels,
  leadIntents,
  leadReminderLabels,
  leadSourceLabels,
  leadSources,
  leadStatusLabels,
  type LeadDirectoryEntry,
  type LeadIntent,
  type LeadListResponse,
  type LeadSource,
  type LeadStatus,
} from "@/lib/leads";
import { enterDelay } from "@/lib/motion";
import { errorMessage, request, send } from "@/lib/request";
import styles from "@/app/workspace/directory.module.css";

const stageFilters: { id: LeadStatus | "active" | "due"; label: string }[] = [
  { id: "active", label: "全部活跃" },
  { id: "due", label: "待跟进提醒" },
  { id: "new", label: "新线索" },
  { id: "contacted", label: "已联系" },
  { id: "visited_assessed", label: "已到店 / 已评估" },
  { id: "negotiating", label: "跟进促单中" },
  { id: "converted", label: "已成交" },
  { id: "lost", label: "已流失" },
];

const dateTimeFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function assessmentBadge(entry: LeadDirectoryEntry) {
  switch (entry.assessment_status) {
    case "published":
      return { label: "已评估 · 方案已发", tone: "bg-success-soft text-on-success-soft" };
    case "draft":
      return { label: "已评估 · 待发方案", tone: "bg-primary-soft text-primary" };
    case "analyzing":
      return { label: "评估分析中", tone: "bg-primary-soft text-primary" };
    case "failed":
      return { label: "评估失败", tone: "bg-error-soft text-on-error-soft" };
    case "capturing":
      return { label: "照片采集中", tone: "bg-warning-soft text-on-warning-soft" };
    default:
      return { label: "未评估", tone: "bg-surface-muted text-muted" };
  }
}

function reminderTone(state: LeadDirectoryEntry["reminder_state"]) {
  switch (state) {
    case "high_overdue":
    case "overdue":
      return "bg-error-soft text-on-error-soft";
    case "due_today":
      return "bg-warning-soft text-on-warning-soft";
    case "post_assessment_pending":
      return "bg-secondary-soft text-on-secondary-soft";
    default:
      return "bg-surface-muted text-muted";
  }
}

function leadsListUrl(isAdmin: boolean, ownerFilter: string) {
  if (!isAdmin || !ownerFilter) return "/api/leads";
  return `/api/leads?owner_id=${encodeURIComponent(ownerFilter)}`;
}

export function LeadDirectoryView() {
  const account = useStaffAccount();
  const isAdmin = account.role === "admin";
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialStatus = (searchParams.get("status") as LeadStatus | "active" | "due" | null) ?? "active";
  const initialOwner = searchParams.get("owner_id") ?? "";
  const initialLeadId = searchParams.get("lead") ?? undefined;

  const [data, setData] = useState<LeadListResponse>();
  const [teachers, setTeachers] = useState<TeacherOption[]>([]);
  const [error, setError] = useState("");
  const loading = !data && !error;

  const [statusFilter, setStatusFilter] = useState<LeadStatus | "active" | "due">(initialStatus);
  const [intentFilter, setIntentFilter] = useState<LeadIntent | "">("");
  const [sourceFilter, setSourceFilter] = useState<LeadSource | "">("");
  const [ownerFilter, setOwnerFilter] = useState<string>(initialOwner);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [createOpen, setCreateOpen] = useState(false);
  const [drawerLeadId, setDrawerLeadId] = useState<string | undefined>(initialLeadId);
  const [convertTarget, setConvertTarget] = useState<LeadDirectoryEntry>();
  const [reassignTarget, setReassignTarget] = useState<LeadDirectoryEntry>();
  const [startingAssessmentId, setStartingAssessmentId] = useState<string>();

  const loadLeads = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await request<LeadListResponse>(leadsListUrl(isAdmin, ownerFilter), { signal });
      if (!signal?.aborted) {
        setData(res);
        setError("");
      }
    } catch (cause) {
      if (!signal?.aborted) setError(errorMessage(cause));
    }
  }, [isAdmin, ownerFilter]);

  useEffect(() => {
    const controller = new AbortController();
    void request<LeadListResponse>(leadsListUrl(isAdmin, ownerFilter), { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          setData(res);
          setError("");
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [isAdmin, ownerFilter]);

  useEffect(() => {
    const resetFilters = () => {
      setStatusFilter("active");
      setIntentFilter("");
      setSourceFilter("");
      setOwnerFilter("");
      setSearch("");
      setDrawerLeadId(undefined);
      setPage(1);
    };
    window.addEventListener("yoga:reset-leads", resetFilters);
    return () => window.removeEventListener("yoga:reset-leads", resetFilters);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    request<{ teachers: TeacherOption[] }>("/api/teachers", { signal: controller.signal })
      .then((res) => { if (!controller.signal.aborted) setTeachers(res.teachers); })
      .catch(() => {});
    return () => controller.abort();
  }, [isAdmin]);

  const filtered = useMemo(() => {
    const entries = data?.leads ?? [];
    const keyword = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (statusFilter === "active" && !isLeadActiveStatus(entry.status)) return false;
      if (statusFilter === "due" && (!entry.reminder_state || entry.reminder_state === "scheduled")) return false;
      if (statusFilter !== "active" && statusFilter !== "due" && entry.status !== statusFilter) return false;
      if (intentFilter && entry.intent_level !== intentFilter) return false;
      if (sourceFilter && entry.source !== sourceFilter) return false;
      if (keyword) {
        const matches = [
          entry.name.toLowerCase(),
          entry.phone_last4?.toLowerCase() ?? "",
          entry.wechat_id?.toLowerCase() ?? "",
          entry.teacher_name.toLowerCase(),
        ].some((part) => part.includes(keyword));
        if (!matches) return false;
      }
      return true;
    });
  }, [data?.leads, statusFilter, intentFilter, sourceFilter, search]);

  const { rows: pageItems, current: currentPage } = pageSlice(filtered, page, pageSize);

  function selectStatus(next: LeadStatus | "active" | "due") {
    setStatusFilter(next);
    setPage(1);
  }

  async function openAssessmentForLead(entry: LeadDirectoryEntry) {
    if (entry.assessment_id) {
      if (entry.assessment_status === "draft" || entry.assessment_status === "published") {
        router.push(`/workspace/students/${entry.student_id}/preview?assessment=${entry.assessment_id}`);
      } else {
        router.push(`/workspace/students/${entry.student_id}/intake/${entry.assessment_id}`);
      }
      return;
    }
    if (startingAssessmentId) return;
    setStartingAssessmentId(entry.id);
    setError("");
    try {
      const { assessment } = await send<{ assessment: { id: string } }>(`/api/students/${entry.student_id}/assessments`, "POST", {
        kind: "initial",
      });
      window.dispatchEvent(new CustomEvent("yoga:leads-changed"));
      router.push(`/workspace/students/${entry.student_id}/intake/${assessment.id}`);
    } catch (cause) {
      setError(errorMessage(cause));
      setStartingAssessmentId(undefined);
    }
  }

  const summary = data?.summary;
  const kpiCards = [
    {
      key: "active",
      tone: "total",
      label: "跟进中潜客",
      value: summary?.active_count,
      detail: "待转化活跃线索",
      icon: UsersRound,
      onClick: () => selectStatus("active"),
    },
    {
      key: "due",
      tone: "followup",
      label: isAdmin ? "待跟进提醒" : "待我跟进",
      value: summary?.due_count,
      detail: summary ? (summary.high_overdue_count ? `高意向逾期 ${summary.high_overdue_count} 人` : "高意向已清零") : "",
      icon: BellRing,
      onClick: () => selectStatus("due"),
    },
    {
      key: "assessed",
      tone: "training",
      label: "已评估促单中",
      value: summary?.visited_assessed_count,
      detail: "已出体态评估报告",
      icon: ClipboardCheck,
      onClick: () => selectStatus("visited_assessed"),
    },
    {
      key: "converted",
      tone: "archive",
      label: "本月已成交",
      value: summary?.converted_this_month,
      detail: summary ? (summary.conversion_rate === null ? "暂无转化率" : `累计转化率 ${summary.conversion_rate}%`) : "",
      icon: BadgeCheck,
      onClick: () => selectStatus("converted"),
    },
  ] as const;

  return (
    <div className={styles.directory}>
      <header className={styles.intro}>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1>客户跟踪</h1>
            {isAdmin && (
              <span className="rounded-full bg-primary-soft px-3 py-0.5 text-xs font-medium text-primary">
                全馆线索视图 · 可指派与移交
              </span>
            )}
          </div>
          <p className={styles.workflow}>
            <Sparkles size={14} aria-hidden="true" />
            <span>从咨询线索、到店体态评估促单到成交转为正式会员，高意向逾期与评估后未回访自动置顶提醒</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isAdmin && (
            <Link href="/workspace/assessment/new" className={styles.secondary}>
              <Camera size={15} aria-hidden="true" />到店先做评估
            </Link>
          )}
          <button type="button" onClick={() => setCreateOpen(true)} className={styles.primary}>
            <Plus size={16} aria-hidden="true" />{isAdmin ? "新建线索并指派" : "新建线索"}
          </button>
        </div>
      </header>

      <Feedback message={error} />

      {/* 顶部 4 张统计卡 */}
      <section className={styles.kpis} aria-label="潜客跟踪统计概览">
        {kpiCards.map(({ key, tone, label, value, detail, icon: Icon, onClick }, index) => (
          <button
            key={key}
            type="button"
            onClick={onClick}
            data-tone={tone}
            style={enterDelay(index)}
            className={`${styles.kpi} enter-stagger text-left transition-shadow hover:shadow-[var(--shadow-raised)]`}
          >
            <div className={styles.kpiHeader}>
              <h2>{label}</h2>
              <span className={styles.kpiIcon}><Icon aria-hidden="true" /></span>
            </div>
            <div className={styles.kpiBody}>
              <strong>{value === undefined ? "—" : <CountUp value={value} onMount />}</strong>
              {detail && <small>{detail}</small>}
            </div>
          </button>
        ))}
      </section>

      {/* 移动端顶部快捷操作 */}
      <div className="flex flex-wrap items-center justify-between gap-2 lg:hidden">
        <h2 className="font-[family-name:var(--display-font)] text-base font-semibold text-ink">潜客清单</h2>
        <div className="flex flex-wrap items-center gap-2">
          {!isAdmin && (
            <Link href="/workspace/assessment/new" className={styles.secondary}>
              <Camera size={15} aria-hidden="true" />到店先评
            </Link>
          )}
          <button type="button" onClick={() => setCreateOpen(true)} className={styles.primary}>
            <Plus size={15} aria-hidden="true" />{isAdmin ? "新建并指派" : "新建线索"}
          </button>
        </div>
      </div>

      {/* 筛选栏 + 列表 */}
      <section className={styles.records} aria-label="潜客线索列表">
        <div className={styles.toolbar}>
          <div className={styles.filters} role="group" aria-label="按阶段筛选">
            {stageFilters.map((filter) => (
              <button
                key={filter.id}
                type="button"
                aria-pressed={statusFilter === filter.id}
                onClick={() => selectStatus(filter.id)}
              >
                {filter.label}
              </button>
            ))}
          </div>

          <div className={styles.toolbarRight}>
            <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-3 lg:flex lg:w-auto lg:items-center">
              {isAdmin && (
                <div className="min-w-0 lg:min-w-[8.5rem]">
                  <AppSelect
                    ariaLabel="按负责老师筛选"
                    variant="compact"
                    className="w-full"
                    value={ownerFilter}
                    onValueChange={(val) => { setOwnerFilter(val); setPage(1); }}
                    options={[
                      { value: "", label: "全部老师" },
                      ...teachers.map((teacher) => ({ value: teacher.id, label: teacher.name })),
                    ]}
                  />
                </div>
              )}
              <div className="min-w-0 lg:min-w-[6.75rem]">
                <AppSelect
                  ariaLabel="按意向度筛选"
                  variant="compact"
                  className="w-full"
                  value={intentFilter}
                  onValueChange={(val) => { setIntentFilter(val as LeadIntent | ""); setPage(1); }}
                  options={[
                    { value: "", label: "全部意向" },
                    ...leadIntents.map((intent) => ({ value: intent, label: leadIntentLabels[intent] })),
                  ]}
                />
              </div>
              <div className={`min-w-0 lg:min-w-[7.25rem] ${isAdmin ? "col-span-2 sm:col-span-1" : ""}`}>
                <AppSelect
                  ariaLabel="按来源筛选"
                  variant="compact"
                  className="w-full"
                  value={sourceFilter}
                  onValueChange={(val) => { setSourceFilter(val as LeadSource | ""); setPage(1); }}
                  options={[
                    { value: "", label: "全部来源" },
                    ...leadSources.map((source) => ({ value: source, label: leadSourceLabels[source] })),
                  ]}
                />
              </div>
            </div>
            <div className={`${styles.search} w-full lg:w-[15.5rem]`}>
              <Search size={15} className="pointer-events-none absolute left-3 text-outline" aria-hidden="true" />
              <AppInput
                type="search"
                aria-label="搜索潜客"
                value={search}
                placeholder="姓名 / 手机末4位 / 微信号"
                className="pl-9"
                onChange={(event) => { setSearch(event.target.value); setPage(1); }}
              />
            </div>
          </div>
        </div>

        {loading ? (
          <div className={styles.loadingRows} role="status">
            <span className="sr-only">正在加载潜客线索…</span>
            {[0, 1, 2, 3].map((row) => <div key={row} className="ui-skeleton" />)}
          </div>
        ) : filtered.length === 0 ? (
          <div className={styles.empty}>
            <UsersRound size={26} aria-hidden="true" />
            <h2>暂无符合条件的潜客线索</h2>
            <p>到店可直接做体态评估并建为潜在客户，或点击上方按钮手动录入线索。</p>
            <button type="button" onClick={() => setCreateOpen(true)} className={styles.primary}>
              <Plus size={15} aria-hidden="true" />{isAdmin ? "新建线索并指派" : "新建潜客线索"}
            </button>
          </div>
        ) : (
          <>
            {/* 桌面表格 */}
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>潜客信息</th>
                    {isAdmin && <th>负责老师</th>}
                    <th>意向度与来源</th>
                    <th>阶段与评估联动</th>
                    <th>提醒与最近跟进</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((entry) => {
                    const assess = assessmentBadge(entry);
                    const active = isLeadActiveStatus(entry.status);
                    return (
                      <tr
                        key={entry.id}
                        className="cursor-pointer"
                        onClick={() => setDrawerLeadId(entry.id)}
                      >
                        <td>
                          <div className={styles.member}>
                            <span className={styles.avatar} aria-hidden="true">
                              {Array.from(entry.name.trim())[0]}
                            </span>
                            <div className={styles.memberText}>
                              <span className={styles.memberName}>
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); setDrawerLeadId(entry.id); }}
                                >
                                  {entry.name}
                                </button>
                              </span>
                              <span className={styles.memberCaption}>
                                {entry.phone_display ?? (entry.wechat_id ? `微信 ${entry.wechat_id}` : "待补联系方式")}
                                {entry.phone_display && entry.wechat_id ? ` · 微信 ${entry.wechat_id}` : ""}
                              </span>
                            </div>
                          </div>
                        </td>
                        {isAdmin && <td className="text-sm text-ink">{entry.teacher_name}</td>}
                        <td>
                          <div className="grid gap-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={
                                  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium " +
                                  (entry.intent_level === "high"
                                    ? "bg-error-soft text-on-error-soft"
                                    : entry.intent_level === "medium"
                                      ? "bg-primary-soft text-primary"
                                      : "bg-surface-muted text-muted")
                                }
                              >
                                <span
                                  className={
                                    "size-1.5 rounded-full " +
                                    (entry.intent_level === "high"
                                      ? "bg-error"
                                      : entry.intent_level === "medium"
                                        ? "bg-primary"
                                        : "bg-outline")
                                  }
                                />
                                {leadIntentLabels[entry.intent_level]}
                              </span>
                              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs text-muted">
                                {entry.source ? leadSourceLabels[entry.source] : "待补来源"}
                              </span>
                            </div>
                            {entry.interest_goals.length > 0 && (
                              <span className="max-w-[14rem] truncate text-xs text-muted">
                                诉求：{entry.interest_goals.join(" / ")}
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <div className="grid justify-items-start gap-1">
                            <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-medium text-primary">
                              {leadStatusLabels[entry.status]}
                            </span>
                            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${assess.tone}`}>
                              {assess.label}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className="grid max-w-[16rem] gap-1">
                            {entry.reminder_state && entry.reminder_state !== "scheduled" ? (
                              <span className={`w-fit rounded-full px-2.5 py-0.5 text-xs font-medium ${reminderTone(entry.reminder_state)}`}>
                                {leadReminderLabels[entry.reminder_state]}
                              </span>
                            ) : entry.next_follow_up_at ? (
                              <span className="text-xs text-muted tabular-nums">
                                预约：{dateTimeFormatter.format(new Date(entry.next_follow_up_at))}
                              </span>
                            ) : (
                              <span className="text-xs text-muted">暂未约下次时间</span>
                            )}
                            <span className="truncate text-xs text-muted">
                              {entry.latest_follow_up
                                ? `${leadFollowUpChannelLabels[entry.latest_follow_up.channel]}：${entry.latest_follow_up.content}`
                                : "暂无沟通记录"}
                            </span>
                          </div>
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {!isAdmin && active && (
                              <button
                                type="button"
                                data-next="true"
                                onClick={() => setDrawerLeadId(entry.id)}
                                className={styles.action}
                              >
                                记跟进
                              </button>
                            )}
                            {!isAdmin && active && (
                              <button
                                type="button"
                                disabled={startingAssessmentId === entry.id}
                                onClick={() => void openAssessmentForLead(entry)}
                                className={styles.action}
                              >
                                {entry.assessment_status === "draft" || entry.assessment_status === "published"
                                  ? "看报告"
                                  : entry.assessment_id
                                    ? "继续评估"
                                    : "发起评估"}
                              </button>
                            )}
                            {!isAdmin && active && (
                              <button
                                type="button"
                                onClick={() => setConvertTarget(entry)}
                                className={styles.action}
                              >
                                <CheckCircle2 size={14} aria-hidden="true" />成交
                              </button>
                            )}
                            {!isAdmin && entry.status === "lost" && (
                              <button type="button" onClick={() => setDrawerLeadId(entry.id)} className={styles.action}>
                                查看 / 激活
                              </button>
                            )}
                            {entry.status === "converted" && (
                              <Link href={`/workspace/students/${entry.student_id}/preview`} className={styles.action}>
                                查看会员报告
                              </Link>
                            )}
                            {isAdmin && entry.status !== "converted" && (
                              <>
                                <button type="button" onClick={() => setDrawerLeadId(entry.id)} className={styles.action}>
                                  查看详情
                                </button>
                                <button type="button" onClick={() => setReassignTarget(entry)} className={styles.action}>
                                  <UserCheck size={14} aria-hidden="true" />移交
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* 手机端单列卡片 */}
            <div className={styles.cards}>
              {pageItems.map((entry) => {
                const assess = assessmentBadge(entry);
                const active = isLeadActiveStatus(entry.status);
                return (
                  <article
                    key={entry.id}
                    className={styles.card}
                    onClick={() => setDrawerLeadId(entry.id)}
                  >
                    <div className={styles.cardHeader}>
                      <div className={styles.member}>
                        <span className={styles.avatar} aria-hidden="true">
                          {Array.from(entry.name.trim())[0]}
                        </span>
                        <div className={styles.memberText}>
                          <span className={styles.memberName}>{entry.name}</span>
                          <span className={styles.memberCaption}>
                            {entry.phone_display ?? (entry.wechat_id ? `微信 ${entry.wechat_id}` : "待补联系方式")}
                            {isAdmin ? ` · ${entry.teacher_name}` : ""}
                          </span>
                        </div>
                      </div>
                      {entry.reminder_state && entry.reminder_state !== "scheduled" ? (
                        <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${reminderTone(entry.reminder_state)}`}>
                          {leadReminderLabels[entry.reminder_state]}
                        </span>
                      ) : (
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-medium text-primary">
                          {leadStatusLabels[entry.status]}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span
                        className={
                          "rounded-full px-2.5 py-0.5 font-medium " +
                          (entry.intent_level === "high"
                            ? "bg-error-soft text-on-error-soft"
                            : entry.intent_level === "medium"
                              ? "bg-primary-soft text-primary"
                              : "bg-surface-muted text-muted")
                        }
                      >
                        {leadIntentLabels[entry.intent_level]}
                      </span>
                      <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-muted">
                        {entry.source ? leadSourceLabels[entry.source] : "待补来源"}
                      </span>
                      <span className={`rounded-full px-2.5 py-0.5 font-medium ${assess.tone}`}>{assess.label}</span>
                    </div>

                    <p className="truncate text-xs text-muted">
                      {entry.latest_follow_up
                        ? `${leadFollowUpChannelLabels[entry.latest_follow_up.channel]}：${entry.latest_follow_up.content}`
                        : "暂无沟通记录"}
                    </p>

                    <div className={`${styles.cardBottom} flex-wrap gap-2`} onClick={(e) => e.stopPropagation()}>
                      <span className="text-xs text-muted tabular-nums">
                        {entry.next_follow_up_at
                          ? `下次：${dateTimeFormatter.format(new Date(entry.next_follow_up_at))}`
                          : leadStatusLabels[entry.status]}
                      </span>
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {!isAdmin && active ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void openAssessmentForLead(entry)}
                              className="inline-flex min-h-9 items-center rounded-full border border-[var(--border)] bg-white px-3 text-xs font-medium text-ink"
                            >
                              {entry.assessment_id ? "评估/报告" : "去评估"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDrawerLeadId(entry.id)}
                              className="inline-flex min-h-9 items-center rounded-full bg-primary px-3 text-xs font-medium text-white"
                            >
                              记跟进
                            </button>
                            <button
                              type="button"
                              onClick={() => setConvertTarget(entry)}
                              className="inline-flex min-h-9 items-center gap-1 rounded-full border border-[var(--border)] bg-white px-3 text-xs font-medium text-ink"
                            >
                              <CheckCircle2 size={13} aria-hidden="true" />成交
                            </button>
                          </>
                        ) : isAdmin && entry.status !== "converted" ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setReassignTarget(entry)}
                              className="inline-flex min-h-9 items-center gap-1 rounded-full border border-[var(--border)] bg-white px-3 text-xs font-medium text-ink"
                            >
                              <UserCheck size={13} aria-hidden="true" />移交
                            </button>
                            <button
                              type="button"
                              onClick={() => setDrawerLeadId(entry.id)}
                              className="inline-flex min-h-9 items-center rounded-full border border-[var(--border)] bg-white px-3 text-xs font-medium text-ink"
                            >
                              查看详情
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setDrawerLeadId(entry.id)}
                            className="inline-flex min-h-9 items-center rounded-full border border-[var(--border)] bg-white px-3 text-xs font-medium text-ink"
                          >
                            查看详情
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            <PaginationBar
              total={filtered.length}
              page={currentPage}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
            />
          </>
        )}
      </section>

      <LeadCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        isAdmin={isAdmin}
        teachers={teachers}
        onCreated={async (leadId) => {
          await loadLeads();
          setDrawerLeadId(leadId);
        }}
      />

      <LeadDrawer
        open={Boolean(drawerLeadId)}
        onClose={() => setDrawerLeadId(undefined)}
        leadId={drawerLeadId}
        isAdmin={isAdmin}
        teachers={teachers}
        onUpdated={() => loadLeads()}
      />

      {convertTarget && (
        <ConvertMemberDialog
          open={Boolean(convertTarget)}
          onOpenChange={(next) => { if (!next) setConvertTarget(undefined); }}
          leadId={convertTarget.id}
          name={convertTarget.name}
          onConverted={() => loadLeads()}
        />
      )}

      {reassignTarget && (
        <ReassignLeadDialog
          open={Boolean(reassignTarget)}
          onOpenChange={(next) => { if (!next) setReassignTarget(undefined); }}
          leadId={reassignTarget.id}
          name={reassignTarget.name}
          currentTeacherId={reassignTarget.teacher_id}
          teachers={teachers}
          onReassigned={() => loadLeads()}
        />
      )}
    </div>
  );
}

"use client";

import {
  Activity, BadgeCheck, ClipboardClock, CloudUpload, Dumbbell, FolderOpen,
  Settings, Sparkles, TrendingUp, UserCheck, UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { AdminOverview } from "@/lib/contracts";
import { overviewRangeLabels, overviewRanges, type OverviewRange } from "@/lib/leads";
import { useStaffAccount } from "@/components/staff/account";
import { errorMessage, request } from "@/lib/request";
import { Feedback, Status } from "@/components/staff/ui";
import { CountUp } from "@/components/ui/motion";
import { enterDelay } from "@/lib/motion";

const dateFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const sourceLabel = { manual: "后台配置", env: "环境变量", unset: "未配置" } as const;

/** 概览只列待复评与逾期潜客最多的老师，完整名单在老师列表分页查看 */
const OVERVIEW_TEACHER_LIMIT = 8;
function topTeachers<T extends { follow_up_count: number; overdue_lead_count: number; student_count: number; active_lead_count: number }>(teachers: T[]) {
  return [...teachers]
    .sort((a, b) =>
      (b.follow_up_count + b.overdue_lead_count) - (a.follow_up_count + a.overdue_lead_count)
      || (b.student_count + b.active_lead_count) - (a.student_count + a.active_lead_count),
    )
    .slice(0, OVERVIEW_TEACHER_LIMIT);
}

export default function AdminOverviewPage() {
  const account = useStaffAccount();
  const router = useRouter();
  const admin = account.role === "admin";
  const [range, setRange] = useState<OverviewRange>("month");
  const [data, setData] = useState<AdminOverview>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!admin) return;
    const controller = new AbortController();
    request<AdminOverview>(`/api/admin/overview?range=${range}`, { signal: controller.signal })
      .then((res) => setData(res))
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [admin, range]);

  if (!admin) {
    return (
      <div className="grid gap-4">
        <Feedback message="只有管理员可以访问全馆数据概览。" />
        <div>
          <Link href="/workspace" className="ui-button ui-button--secondary">返回学生档案</Link>
        </div>
      </div>
    );
  }

  const kpis = data?.kpis;
  const kpiCards = [
    {
      key: "total",
      label: "正式会员总数",
      value: kpis ? kpis.total_students : undefined,
      detail: kpis ? `本月新增 +${kpis.new_this_month}` : "",
      icon: FolderOpen,
      tone: "primary",
    },
    {
      key: "training",
      label: "训练进行中",
      value: kpis ? kpis.training_count : undefined,
      detail: kpis ? (kpis.average_progress === null ? "完课率待记录" : `平均完课率 ${kpis.average_progress}%`) : "",
      icon: Dumbbell,
      tone: "secondary",
    },
    {
      key: "followup",
      label: "待设定 / 待复评",
      value: kpis ? kpis.pending_follow_up : undefined,
      detail: kpis ? `待设定 ${kpis.pending_plan} · 待复评 ${kpis.reassess_count}` : "",
      icon: ClipboardClock,
      tone: "warning",
    },
    {
      key: "archive",
      label: "已结课归档",
      value: kpis ? kpis.archived_count : undefined,
      detail: kpis ? `活跃教练 ${kpis.active_teachers} 名` : "",
      icon: BadgeCheck,
      tone: "success",
    },
  ] as const;

  const todayKey = dateFormatter.format(new Date());
  const todayAssessments = data?.recent_assessments.filter((item) => dateFormatter.format(new Date(item.created_at)) === todayKey).length ?? 0;

  return (
    <div className="grid min-w-0 gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-[family-name:var(--display-font)] text-2xl font-semibold text-ink">全馆数据概览</h1>
          <p className="mt-1 text-sm text-muted">汇总全馆正式会员带教、售前线索转化漏斗、教练工作分布与后台服务健康状态。</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-white px-3 py-1.5 text-xs font-medium text-muted shadow-[var(--shadow-card)] tabular-nums">
            统计日期：{todayKey}
          </span>
          <Link href="/workspace/leads" className="ui-button ui-button--secondary max-sm:min-h-9 max-sm:px-3 max-sm:text-xs">
            <TrendingUp size={15} aria-hidden="true" /> 查看客户跟踪
          </Link>
          <Link href="/workspace/students" className="ui-button ui-button--secondary max-sm:min-h-9 max-sm:px-3 max-sm:text-xs">
            <UsersRound size={15} aria-hidden="true" /> 查看全馆档案
          </Link>
          <Link href="/workspace/teachers" className="ui-button ui-button--primary max-sm:min-h-9 max-sm:px-3 max-sm:text-xs">
            <UserCheck size={15} aria-hidden="true" /> 管理老师账户
          </Link>
        </div>
      </header>

      <Feedback message={error} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4" aria-label="全馆统计概览">
        {kpiCards.map(({ key, label, value, detail, icon: Icon, tone }, index) => {
          const iconStyles = {
            primary: "bg-surface-muted text-primary",
            secondary: "bg-secondary-soft text-on-secondary-soft",
            warning: "bg-warning-soft text-on-warning-soft",
            success: "bg-success-soft text-on-success-soft",
          }[tone];
          const valColor = tone === "secondary" ? "text-primary" : tone === "warning" ? "text-warning" : "text-ink";
          return (
            <article key={key} style={enterDelay(index)} className="enter-stagger grid min-w-0 gap-3 rounded-[var(--radius-md)] bg-white shadow-[var(--shadow-card)] p-4 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted">{label}</span>
                <span className={`grid size-7 place-items-center rounded-[var(--radius-sm)] ${iconStyles}`}>
                  <Icon size={16} aria-hidden="true" />
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <strong className={`font-[family-name:var(--display-font)] text-[1.75rem] leading-tight font-semibold tracking-tight tabular-nums ${valColor}`}>{value === undefined ? "—" : <CountUp value={value} onMount />}</strong>
                {detail && <span className="text-xs text-muted tabular-nums">{detail}</span>}
              </div>
            </article>
          );
        })}
      </section>

      {/* 线索转化与来源板块 */}
      <section className="grid min-w-0 gap-4 rounded-[var(--radius-md)] bg-white p-4 shadow-[var(--shadow-card)] sm:p-6" aria-label="线索转化与来源">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--divider)] pb-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-sm)] bg-primary-soft text-primary">
              <TrendingUp size={16} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="font-[family-name:var(--display-font)] text-base font-semibold text-ink">线索转化与来源</h2>
              <p className="text-xs text-muted">活跃潜客与待跟进为当前实时积压，漏斗各阶段与渠道排行按所选范围统计。</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-full bg-surface-muted p-1" role="group" aria-label="统计时间范围">
              {overviewRanges.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={range === item}
                  onClick={() => setRange(item)}
                  className={
                    "min-h-8 rounded-full px-3 py-1 text-xs font-medium transition-colors " +
                    (range === item ? "bg-primary text-white" : "text-muted hover:text-ink")
                  }
                >
                  {overviewRangeLabels[item]}
                </button>
              ))}
            </div>
            <Link href="/workspace/leads" className="text-xs font-medium text-primary hover:underline">
              进入客户跟踪 →
            </Link>
          </div>
        </header>

        {!data ? (
          <div role="status" className="grid gap-3">
            <span className="sr-only">正在汇总线索转化数据…</span>
            <div className="h-24 ui-skeleton" />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* 左栏：漏斗与核心指标 */}
            <div className="grid min-w-0 content-start gap-4 lg:col-span-7">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-[var(--radius-sm)] bg-surface-muted/70 p-3">
                  <span className="text-xs text-muted">活跃潜客</span>
                  <p className="mt-1 font-[family-name:var(--display-font)] text-xl font-semibold text-ink tabular-nums">
                    {data.lead_funnel.active_count}
                  </p>
                </div>
                <Link
                  href="/workspace/leads?status=due"
                  className="min-w-0 rounded-[var(--radius-sm)] bg-warning-soft/55 p-3 transition-colors hover:bg-warning-soft"
                >
                  <span className="text-xs text-on-warning-soft">待跟进提醒</span>
                  <p className="mt-1 font-[family-name:var(--display-font)] text-xl font-semibold text-warning tabular-nums">
                    {data.lead_funnel.due_count}
                  </p>
                  {data.lead_funnel.high_overdue_count > 0 && (
                    <span className="mt-0.5 block text-[11px] font-medium text-error tabular-nums">
                      高意向逾期 {data.lead_funnel.high_overdue_count} 人
                    </span>
                  )}
                </Link>
                <div className="rounded-[var(--radius-sm)] bg-surface-muted/70 p-3">
                  <span className="text-xs text-muted">已评估率</span>
                  <p className="mt-1 font-[family-name:var(--display-font)] text-xl font-semibold text-primary tabular-nums">
                    {data.lead_funnel.assessed_rate === null ? "—" : `${data.lead_funnel.assessed_rate}%`}
                  </p>
                </div>
                <div className="rounded-[var(--radius-sm)] bg-surface-muted/70 p-3">
                  <span className="text-xs text-muted">成交转化率</span>
                  <p className="mt-1 font-[family-name:var(--display-font)] text-xl font-semibold text-on-success-soft tabular-nums">
                    {data.lead_funnel.conversion_rate === null ? "—" : `${data.lead_funnel.conversion_rate}%`}
                  </p>
                </div>
              </div>

              <div className="grid gap-2.5">
                {data.lead_funnel.stages.map((stage) => {
                  const maxCount = Math.max(1, data.lead_funnel.total_leads);
                  const pct = Math.round((stage.count * 100) / maxCount);
                  const barTone = stage.status === "converted"
                    ? "bg-success"
                    : stage.status === "lost"
                      ? "bg-outline"
                      : "bg-primary";
                  return (
                    <div key={stage.status} className="grid grid-cols-[5.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 text-xs sm:grid-cols-[7.5rem_minmax(0,1fr)_3.25rem] sm:gap-3">
                      <span className="truncate font-medium text-ink">{stage.label}</span>
                      <div className="h-2 overflow-hidden rounded-full bg-surface-muted">
                        <div className={`h-full rounded-full ${barTone}`} style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-right font-semibold text-ink tabular-nums">{stage.count} 人</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 右栏：来源渠道排行 */}
            <div className="grid min-w-0 content-start gap-3 lg:col-span-5 lg:border-l lg:border-[var(--divider)] lg:pl-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-ink">线索来源渠道排行</h3>
                <span className="text-xs text-muted tabular-nums">共 {data.lead_funnel.total_leads} 条线索</span>
              </div>
              {data.lead_sources.length ? (
                <ul className="grid min-w-0 gap-2.5">
                  {data.lead_sources.map((src) => (
                    <li key={src.source} className="grid min-w-0 gap-1.5 rounded-[var(--radius-sm)] bg-surface-muted/55 px-3 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <strong className="font-medium text-ink">{src.label}</strong>
                        <span className="text-muted tabular-nums">
                          {src.total} 条 · 成交 {src.converted} ({src.conversion_rate ?? 0}%)
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-white">
                        <div
                          className="h-full rounded-full bg-secondary"
                          style={{ width: `${Math.round((src.total * 100) / Math.max(1, data.lead_funnel.total_leads))}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-[var(--radius-sm)] bg-surface-muted/55 px-3.5 py-4 text-xs text-muted">
                  当前时间范围内暂无潜客线索记录。
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="grid min-w-0 content-start gap-5 lg:col-span-8">
          <section className="overflow-hidden rounded-[var(--radius-md)] bg-white shadow-[var(--shadow-card)]" aria-label="老师带教分布">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--divider)] px-4 py-3.5 sm:px-6 sm:py-4">
              <div>
                <h2 className="font-[family-name:var(--display-font)] text-base font-semibold text-ink">老师带教分布表</h2>
                <p className="text-xs text-muted">
                  {data && data.teachers.length > OVERVIEW_TEACHER_LIMIT ? `按待复评与逾期潜客显示前 ${OVERVIEW_TEACHER_LIMIT} 位 · ` : ""}点击行筛选正式会员档案，点击潜客列查看该老师客户跟踪
                </p>
              </div>
              <Link href="/workspace/teachers" className="text-xs font-medium text-primary hover:underline">
                管理老师 →
              </Link>
            </header>

            {!data ? (
              <div role="status" className="grid gap-3 p-6">
                <span className="sr-only">正在汇总老师数据…</span>
                {[0, 1, 2].map((row) => <div key={row} aria-hidden="true" className="ui-skeleton h-9" />)}
              </div>
            ) : data.teachers.length === 0 ? (
              <div className="p-6 text-sm text-muted">尚未开通老师账户，请先前往「老师列表」开通。</div>
            ) : (
              <>
                <div className="hidden overflow-x-auto overflow-y-hidden md:block">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="whitespace-nowrap border-b border-[var(--divider)] text-xs font-medium text-muted">
                        <th className="py-3 pl-4 pr-2 sm:px-6">老师</th>
                        <th className="px-2 py-3 tabular-nums sm:px-3">正式会员</th>
                        <th className="px-2 py-3 tabular-nums sm:px-3">训练中</th>
                        <th className="px-2 py-3 tabular-nums sm:px-3">待复评</th>
                        <th className="px-2 py-3 tabular-nums sm:px-3">跟进潜客</th>
                        <th className="py-3 pl-2 pr-4 text-right tabular-nums sm:px-6">逾期未跟进</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--divider)]">
                      {topTeachers(data.teachers).map((teacher) => {
                        const targetHref = `/workspace/students?teacher=${encodeURIComponent(teacher.id)}`;
                        const leadsHref = `/workspace/leads?owner_id=${encodeURIComponent(teacher.id)}`;
                        const overdueHref = `/workspace/leads?owner_id=${encodeURIComponent(teacher.id)}&status=due`;
                        return (
                          <tr
                            key={teacher.id}
                            onClick={() => router.push(targetHref)}
                            className="cursor-pointer transition-colors hover:bg-surface-muted/55"
                          >
                            <td className="py-4 pl-4 pr-2 sm:px-6">
                              <Link href={targetHref} className="flex max-w-[9.5rem] items-center gap-2.5 sm:max-w-[18rem] lg:max-w-none" onClick={(e) => e.stopPropagation()}>
                                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-medium text-primary">
                                  {Array.from(teacher.name.trim())[0]}
                                </span>
                                <div className="min-w-0">
                                  <p className="truncate font-semibold text-ink">{teacher.name}</p>
                                  <p className="truncate text-xs text-muted">{teacher.banned ? "已停用" : teacher.login_alias ?? teacher.email}</p>
                                </div>
                              </Link>
                            </td>
                            <td className="px-2 py-4 font-semibold text-ink tabular-nums sm:px-3">{teacher.student_count}</td>
                            <td className={`px-2 py-4 font-medium tabular-nums sm:px-3 ${teacher.training_count ? "text-primary" : "text-meta"}`}>{teacher.training_count}</td>
                            <td className={`px-2 py-4 font-medium tabular-nums sm:px-3 ${teacher.follow_up_count ? "text-on-warning-soft" : "text-meta"}`}>{teacher.follow_up_count}</td>
                            <td className="px-2 py-4 tabular-nums sm:px-3" onClick={(e) => e.stopPropagation()}>
                              <Link
                                href={leadsHref}
                                className={`font-medium hover:underline ${teacher.active_lead_count ? "text-primary" : "text-meta"}`}
                              >
                                {teacher.active_lead_count}
                              </Link>
                            </td>
                            <td className="py-4 pl-2 pr-4 text-right tabular-nums sm:px-6" onClick={(e) => e.stopPropagation()}>
                              <Link
                                href={overdueHref}
                                className={`font-medium hover:underline ${teacher.overdue_lead_count ? "text-error" : "text-meta"}`}
                              >
                                {teacher.overdue_lead_count}
                              </Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* 手机端老师带教分布卡片 */}
                <div className="grid gap-2.5 p-4 md:hidden" role="region" aria-label="老师带教分布卡片列表">
                  {topTeachers(data.teachers).map((teacher) => {
                    const targetHref = `/workspace/students?teacher=${encodeURIComponent(teacher.id)}`;
                    const leadsHref = `/workspace/leads?owner_id=${encodeURIComponent(teacher.id)}`;
                    const overdueHref = `/workspace/leads?owner_id=${encodeURIComponent(teacher.id)}&status=due`;
                    return (
                      <article
                        key={teacher.id}
                        className="grid min-w-0 gap-2.5 rounded-[var(--radius-sm)] border border-[var(--divider)] bg-surface-subtle/70 p-3"
                      >
                        <Link href={targetHref} className="flex min-w-0 items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-medium text-primary">
                              {Array.from(teacher.name.trim())[0]}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold text-ink">{teacher.name}</p>
                              <p className="truncate text-xs text-muted">{teacher.banned ? "已停用" : teacher.login_alias ?? teacher.email}</p>
                            </div>
                          </div>
                          <span className="shrink-0 text-xs font-medium text-primary">查档案 →</span>
                        </Link>
                        <div className="grid grid-cols-3 gap-1.5 text-center text-xs">
                          <div className="rounded-[var(--radius-sm)] bg-white px-2 py-1.5">
                            <span className="block text-[11px] text-muted">正式会员</span>
                            <strong className="font-semibold text-ink tabular-nums">{teacher.student_count}</strong>
                          </div>
                          <div className="rounded-[var(--radius-sm)] bg-white px-2 py-1.5">
                            <span className="block text-[11px] text-muted">训练中</span>
                            <strong className={`font-semibold tabular-nums ${teacher.training_count ? "text-primary" : "text-meta"}`}>{teacher.training_count}</strong>
                          </div>
                          <div className="rounded-[var(--radius-sm)] bg-white px-2 py-1.5">
                            <span className="block text-[11px] text-muted">待复评</span>
                            <strong className={`font-semibold tabular-nums ${teacher.follow_up_count ? "text-on-warning-soft" : "text-meta"}`}>{teacher.follow_up_count}</strong>
                          </div>
                          <Link href={leadsHref} className="rounded-[var(--radius-sm)] bg-white px-2 py-1.5 transition-colors hover:bg-primary-soft/50">
                            <span className="block text-[11px] text-muted">跟进潜客</span>
                            <strong className={`font-semibold tabular-nums ${teacher.active_lead_count ? "text-primary" : "text-meta"}`}>{teacher.active_lead_count}</strong>
                          </Link>
                          <Link href={overdueHref} className="rounded-[var(--radius-sm)] bg-white px-2 py-1.5 transition-colors hover:bg-error-soft/50">
                            <span className="block text-[11px] text-muted">逾期未跟进</span>
                            <strong className={`font-semibold tabular-nums ${teacher.overdue_lead_count ? "text-error" : "text-meta"}`}>{teacher.overdue_lead_count}</strong>
                          </Link>
                        </div>
                      </article>
                    );
                  })}
                </div>

                {data.teachers.length > OVERVIEW_TEACHER_LIMIT && (
                  <Link href="/workspace/teachers" className="flex min-h-11 items-center justify-center border-t border-[var(--divider)] text-sm font-medium text-primary hover:bg-surface-muted/55">
                    查看全部 {data.teachers.length} 位老师 →
                  </Link>
                )}
              </>
            )}
          </section>

          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <Link
              href="/workspace/settings"
              className="flex min-w-0 items-center justify-between gap-3 ui-card-link rounded-[var(--radius-md)] bg-white p-4 shadow-[var(--shadow-card)]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-[var(--radius-sm)] bg-primary-soft text-primary">
                  <Sparkles size={17} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">OpenAI 服务</p>
                  <p className="truncate text-xs text-muted">
                    {data ? `模型：${data.services.openai_model || "未设置"} · ${sourceLabel[data.services.openai_source]}` : "读取中…"}
                  </p>
                </div>
              </div>
              {data && <Status tone={data.services.openai_configured ? "green" : "warm"}>{data.services.openai_configured ? "已配置" : "待配置"}</Status>}
            </Link>

            <Link
              href="/workspace/settings"
              className="flex min-w-0 items-center justify-between gap-3 ui-card-link rounded-[var(--radius-md)] bg-white p-4 shadow-[var(--shadow-card)]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-[var(--radius-sm)] bg-secondary-soft text-on-secondary-soft">
                  <CloudUpload size={17} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">RustFS 存储</p>
                  <p className="truncate text-xs text-muted">
                    {data ? `存储桶：${data.services.rustfs_bucket || "未设置"} · ${sourceLabel[data.services.rustfs_source]}` : "读取中…"}
                  </p>
                </div>
              </div>
              {data && <Status tone={data.services.rustfs_configured ? "green" : "warm"}>{data.services.rustfs_configured ? "已配置" : "待配置"}</Status>}
            </Link>
          </div>
        </div>

        <section className="grid min-w-0 content-start gap-3 rounded-[var(--radius-md)] bg-white p-4 shadow-[var(--shadow-card)] sm:p-6 lg:col-span-4" aria-label="最近评估动态">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="grid size-8 place-items-center rounded-lg bg-secondary-soft text-on-secondary-soft">
                <Activity size={16} aria-hidden="true" />
              </span>
              <h2 className="font-[family-name:var(--display-font)] text-base font-semibold text-ink">最近评估动态</h2>
            </div>
            <div className="flex items-center gap-2">
              {data && <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-medium text-primary tabular-nums">今日 {todayAssessments} 条</span>}
              <Link href="/workspace/settings" aria-label="前往服务配置" className="text-muted hover:text-primary"><Settings size={14} aria-hidden="true" /></Link>
            </div>
          </div>
          {data?.recent_assessments.length ? (
            <ul className="grid min-w-0 gap-2">
              {data.recent_assessments.map((item) => (
                <li key={item.id} className="min-w-0">
                  <Link
                    href={`/workspace/students/${item.student_id}/preview?assessment=${item.id}`}
                    className="flex min-w-0 items-center justify-between gap-2 rounded-[var(--radius-sm)] bg-surface-muted/55 px-3 py-2.5 transition-colors hover:bg-surface-muted"
                  >
                    <div className="min-w-0">
                      <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-ink">
                        <span className="truncate">{item.student_name} · {item.kind === "initial" ? "初评" : `第${item.stage}阶段复测`}</span>
                        {item.customer_stage === "lead" && (
                          <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted">
                            潜客
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-muted tabular-nums">
                        {item.teacher_name} · {dateFormatter.format(new Date(item.created_at))}
                      </p>
                    </div>
                    <Status tone={item.completed ? "green" : "warm"}>{item.completed ? "已生成" : "采集中"}</Status>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">暂无评估记录。</p>
          )}
        </section>
      </div>
    </div>
  );
}

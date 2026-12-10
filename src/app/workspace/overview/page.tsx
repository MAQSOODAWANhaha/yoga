"use client";

import {
  Activity, ArrowRight, BadgeCheck, ClipboardClock, Dumbbell, FolderOpen,
  Server, Settings, UserCheck, UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { AdminOverview } from "@/server/admin-overview";
import { useStaffAccount } from "@/components/staff/account";
import { errorMessage, request } from "@/components/staff/request";
import { Feedback, Status } from "@/components/staff/ui";

const dateFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const sourceLabel = { manual: "后台配置", env: "环境变量", unset: "未配置" } as const;

export default function AdminOverviewPage() {
  const account = useStaffAccount();
  const admin = account.role === "admin";
  const [data, setData] = useState<AdminOverview>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!admin) return;
    const controller = new AbortController();
    request<AdminOverview>("/api/admin/overview", { signal: controller.signal })
      .then((res) => setData(res))
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [admin]);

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
      label: "在档会员总数",
      value: kpis ? String(kpis.totalStudents) : "—",
      detail: kpis ? `本月新增 +${kpis.newThisMonth}` : "",
      icon: FolderOpen,
      tone: "primary",
    },
    {
      key: "training",
      label: "训练进行中",
      value: kpis ? String(kpis.trainingCount) : "—",
      detail: kpis ? (kpis.averageProgress === null ? "完课率待记录" : `平均完课率 ${kpis.averageProgress}%`) : "",
      icon: Dumbbell,
      tone: "secondary",
    },
    {
      key: "followup",
      label: "待设定 / 待复评",
      value: kpis ? String(kpis.pendingFollowUp) : "—",
      detail: kpis ? `待设定 ${kpis.pendingPlan} · 待复评 ${kpis.reassessCount}` : "",
      icon: ClipboardClock,
      tone: "warning",
    },
    {
      key: "archive",
      label: "已结课归档",
      value: kpis ? String(kpis.archivedCount) : "—",
      detail: kpis ? `活跃教练 ${kpis.activeTeachers} 名` : "",
      icon: BadgeCheck,
      tone: "success",
    },
  ] as const;

  return (
    <div className="grid min-w-0 gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-[family-name:var(--display-font)] text-2xl font-semibold text-ink">数据概览</h1>
          <p className="mt-1 text-sm text-muted">全馆会员体态评估统计、教练带教分布与服务运行状态（管理员只读视图）。</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/workspace/students" className="ui-button ui-button--secondary">
            <UsersRound size={15} aria-hidden="true" /> 查看全馆档案
          </Link>
          <Link href="/workspace/teachers" className="ui-button ui-button--primary">
            <UserCheck size={15} aria-hidden="true" /> 管理老师账户
          </Link>
        </div>
      </header>

      <Feedback message={error} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4" aria-label="全馆统计概览">
        {kpiCards.map(({ key, label, value, detail, icon: Icon, tone }) => {
          const iconStyles = {
            primary: "bg-surface-muted text-primary",
            secondary: "bg-secondary-soft text-on-secondary-soft",
            warning: "bg-warning-soft text-on-warning-soft",
            success: "bg-success-soft text-on-success-soft",
          }[tone];
          const valColor = tone === "secondary" ? "text-primary" : tone === "warning" ? "text-warning" : "text-ink";
          return (
            <article key={key} className="grid min-w-0 gap-3 rounded-[var(--radius-md)] bg-white shadow-[var(--shadow-card)] p-4 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted">{label}</span>
                <span className={`grid size-7 place-items-center rounded-[var(--radius-sm)] ${iconStyles}`}>
                  <Icon size={16} aria-hidden="true" />
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <strong className={`font-[family-name:var(--display-font)] text-[1.75rem] leading-tight font-semibold tracking-tight tabular-nums ${valColor}`}>{value}</strong>
                {detail && <span className="text-xs text-muted tabular-nums">{detail}</span>}
              </div>
            </article>
          );
        })}
      </section>

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-[var(--radius-md)] bg-white shadow-[var(--shadow-card)] min-w-0 lg:col-span-8 overflow-hidden" aria-label="老师带教分布">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--divider)] px-6 py-4">
            <div>
              <h2 className="font-[family-name:var(--display-font)] text-base font-semibold text-ink">老师带教分布</h2>
              <p className="text-xs text-muted">按创建档案统计每位教练负责的会员状态</p>
            </div>
            <Link href="/workspace/teachers" className="text-xs font-medium text-primary hover:underline">
              前往管理 →
            </Link>
          </header>

          {!data ? (
            <p role="status" className="p-6 text-sm text-muted">正在汇总老师数据…</p>
          ) : data.teachers.length === 0 ? (
            <div className="p-6 text-sm text-muted">尚未开通老师账户，请先前往「老师管理」开通。</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="whitespace-nowrap border-b border-[var(--divider)] text-xs font-medium text-muted">
                    <th className="px-6 py-3">教练</th>
                    <th className="px-3 py-3">状态</th>
                    <th className="px-3 py-3 tabular-nums">在档总数</th>
                    <th className="px-3 py-3 tabular-nums">训练中</th>
                    <th className="px-3 py-3 tabular-nums">待跟进</th>
                    <th className="px-3 py-3 tabular-nums">已结课</th>
                    <th className="px-6 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--divider)]">
                  {data.teachers.map((teacher) => (
                    <tr key={teacher.id} className="transition-colors hover:bg-surface-muted/45">
                      <td className="max-w-56 px-6 py-4">
                        <div className="flex items-center gap-2.5">
                          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary-soft text-xs font-medium text-on-secondary-soft">
                            {Array.from(teacher.name.trim())[0]}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink">{teacher.name}</p>
                            <p className="truncate text-xs text-muted" title={teacher.loginAlias ?? teacher.email}>{teacher.loginAlias ?? teacher.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-4">
                        <Status tone={teacher.banned ? "neutral" : "green"}>{teacher.banned ? "已停用" : "正常"}</Status>
                      </td>
                      <td className="px-3 py-4 font-medium tabular-nums">{teacher.studentCount}</td>
                      <td className="px-3 py-4 text-primary font-medium tabular-nums">{teacher.trainingCount}</td>
                      <td className="px-3 py-4 text-warning font-medium tabular-nums">{teacher.followUpCount}</td>
                      <td className="px-3 py-4 text-success font-medium tabular-nums">{teacher.archivedCount}</td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/workspace/students?teacher=${encodeURIComponent(teacher.id)}`}
                          className="inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium text-muted transition-colors hover:bg-primary-soft hover:text-primary"
                        >
                          查看名下学生<ArrowRight size={13} aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="grid min-w-0 gap-6 lg:col-span-4 content-start">
          <section className="rounded-[var(--radius-md)] bg-white shadow-[var(--shadow-card)] min-w-0 p-5 sm:p-6 grid gap-4" aria-label="服务运行状态">
            <header className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Server size={16} aria-hidden="true" />
                </span>
                <h2 className="font-[family-name:var(--display-font)] text-base font-semibold text-ink">服务配置状态</h2>
              </div>
              <Link href="/workspace/settings" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                <Settings size={13} aria-hidden="true" />配置
              </Link>
            </header>
            {data ? (
              <div className="grid gap-3">
                <div className="rounded-[var(--radius-sm)] bg-surface-muted/55 p-3 grid gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-ink">OpenAI Responses API</span>
                    <Status tone={data.services.openaiConfigured ? "green" : "warm"}>
                      {data.services.openaiConfigured ? "已配置" : "待配置"}
                    </Status>
                  </div>
                  <p className="text-xs text-muted tabular-nums">
                    模型：{data.services.openaiModel || "未设置"} · 来源：{sourceLabel[data.services.openaiSource]}
                  </p>
                </div>
                <div className="rounded-[var(--radius-sm)] bg-surface-muted/55 p-3 grid gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-ink">RustFS 对象存储</span>
                    <Status tone={data.services.rustfsConfigured ? "green" : "warm"}>
                      {data.services.rustfsConfigured ? "已配置" : "待配置"}
                    </Status>
                  </div>
                  <p className="text-xs text-muted tabular-nums">
                    存储桶：{data.services.rustfsBucket || "未设置"} · 来源：{sourceLabel[data.services.rustfsSource]}
                  </p>
                </div>
              </div>
            ) : <p className="text-xs text-muted">正在读取配置状态…</p>}
          </section>

          <section className="rounded-[var(--radius-md)] bg-white shadow-[var(--shadow-card)] min-w-0 p-5 sm:p-6 grid gap-3" aria-label="最近评估动态">
            <div className="flex items-center gap-2">
              <span className="grid size-8 place-items-center rounded-lg bg-secondary-soft text-on-secondary-soft">
                <Activity size={16} aria-hidden="true" />
              </span>
              <h2 className="font-[family-name:var(--display-font)] text-base font-semibold text-ink">最近评估动态</h2>
            </div>
            {data?.recentAssessments.length ? (
              <ul className="grid gap-2">
                {data.recentAssessments.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={`/workspace/students/${item.studentId}/preview?assessment=${item.id}`}
                      className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] bg-surface-muted/55 px-3 py-2.5 transition-colors hover:bg-surface-muted"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">
                          {item.studentName} · {item.kind === "initial" ? "初评" : `第${item.stage}阶段复测`}
                        </p>
                        <p className="text-xs text-muted tabular-nums">
                          {item.teacherName} · {dateFormatter.format(new Date(item.createdAt))}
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
    </div>
  );
}

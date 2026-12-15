"use client";

import Link from "next/link";
import { ArrowRightLeft, Ban, CheckCircle2, KeyRound, Pencil, Search, Trash2, UserRoundPlus } from "lucide-react";
import { useEffect, useState, type FormEvent, useRef } from "react";
import type { StaffUser } from "@/lib/contracts";
import { useStaffAccount } from "@/components/staff/account";
import { errorMessage, request, send } from "@/lib/request";
import { AppDialog, AppInput, AppSelect, Button, Feedback, Field, Input, PageHeading, Status } from "@/components/staff/ui";
import { useSlidingIndicator } from "@/components/ui/motion";
import { PaginationBar, pageSlice } from "@/components/staff/pagination-bar";

type TeacherAccount = StaffUser & {
  login_alias: string | null;
  banned: boolean;
  student_count: number;
  created_at: string;
};

type ModalState =
  | { kind: "create" }
  | { kind: "edit"; teacher: TeacherAccount }
  | { kind: "toggle-ban"; teacher: TeacherAccount }
  | { kind: "transfer"; teacher: TeacherAccount }
  | { kind: "delete"; teacher: TeacherAccount };

export default function TeachersPage() {
  const admin = useStaffAccount().role === "admin";
  const [teachers, setTeachers] = useState<TeacherAccount[]>();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "banned">("all");
  const filterRef = useRef<HTMLDivElement>(null);
  useSlidingIndicator(filterRef, statusFilter);
  const [modal, setModal] = useState<ModalState>();
  const [transferTargetId, setTransferTargetId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialogError, setDialogError] = useState("");

  async function reloadTeachers(signal?: AbortSignal) {
    const result = await request<{ teachers: TeacherAccount[] }>("/api/teachers", { signal });
    if (!signal?.aborted) setTeachers(result.teachers);
  }

  useEffect(() => {
    if (!admin) return;
    const controller = new AbortController();
    request<{ teachers: TeacherAccount[] }>("/api/teachers", { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setTeachers(result.teachers);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [admin]);

  function openModal(next: ModalState) {
    setDialogError("");
    if (next.kind === "transfer") {
      const candidate = (teachers ?? []).find((t) => t.id !== next.teacher.id && !t.banned);
      setTransferTargetId(candidate?.id ?? "");
    }
    setModal(next);
  }

  function closeModal() {
    if (busy) return;
    setModal(undefined);
    setDialogError("");
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setDialogError("");
    setError("");
    setNotice("");
    try {
      const { user } = await send<{ user: TeacherAccount }>("/api/teachers", "POST", {
        name: String(form.get("name")).trim(),
        email: String(form.get("email")).trim(),
        password: String(form.get("password")),
        login_alias: String(form.get("login_alias") ?? "").trim(),
      });
      setTeachers((current) => [user, ...(current ?? [])]);
      setNotice(`已开通老师账户：${user.name}（${user.email}）`);
      setModal(undefined);
    } catch (cause) {
      setDialogError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleEdit(event: FormEvent<HTMLFormElement>, teacher: TeacherAccount) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    const payload: Record<string, unknown> = {
      name: String(form.get("name")).trim(),
      email: String(form.get("email")).trim(),
      login_alias: String(form.get("login_alias") ?? "").trim() || null,
    };
    if (password) payload.password = password;

    setBusy(true);
    setDialogError("");
    setError("");
    setNotice("");
    try {
      const { user } = await send<{ user: TeacherAccount }>(`/api/teachers/${teacher.id}`, "PATCH", payload);
      setTeachers((current) => current?.map((item) => item.id === user.id ? user : item));
      setNotice(`已更新老师信息：${user.name}${password ? "（已重置登录密码）" : ""}`);
      setModal(undefined);
    } catch (cause) {
      setDialogError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleBan(teacher: TeacherAccount) {
    setBusy(true);
    setDialogError("");
    setError("");
    setNotice("");
    try {
      const { user } = await send<{ user: TeacherAccount }>(`/api/teachers/${teacher.id}`, "PATCH", {
        banned: !teacher.banned,
      });
      setTeachers((current) => current?.map((item) => item.id === user.id ? user : item));
      setNotice(user.banned ? `已停用老师账号「${user.name}」，其现有会话已失效。` : `已恢复老师账号「${user.name}」的登录权限。`);
      setModal(undefined);
    } catch (cause) {
      setDialogError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleTransfer(event: FormEvent<HTMLFormElement>, teacher: TeacherAccount) {
    event.preventDefault();
    if (!transferTargetId) {
      setDialogError("请选择接收学生档案的启用老师。");
      return;
    }
    setBusy(true);
    setDialogError("");
    setError("");
    setNotice("");
    try {
      const { transferred_count: transferredCount } = await send<{ transferred_count: number }>(`/api/teachers/${teacher.id}/transfer`, "POST", {
        target_teacher_id: transferTargetId,
      });
      const targetName = teachers?.find((item) => item.id === transferTargetId)?.name ?? "目标老师";
      await reloadTeachers();
      setNotice(`已将「${teacher.name}」名下的 ${transferredCount} 名学生档案移交至「${targetName}」。`);
      setModal(undefined);
    } catch (cause) {
      setDialogError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(teacher: TeacherAccount) {
    setBusy(true);
    setDialogError("");
    setError("");
    setNotice("");
    try {
      await send<{ deleted: boolean }>(`/api/teachers/${teacher.id}`, "DELETE");
      setTeachers((current) => current?.filter((item) => item.id !== teacher.id));
      setNotice(`已删除老师账户：${teacher.name}`);
      setModal(undefined);
    } catch (cause) {
      setDialogError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  if (!admin) return <Feedback message="只有管理员可以管理老师账户。" />;

  const filtered = (teachers ?? []).filter((teacher) => {
    if (statusFilter === "active" && teacher.banned) return false;
    if (statusFilter === "banned" && !teacher.banned) return false;
    const keyword = query.trim().toLowerCase();
    if (!keyword) return true;
    return [teacher.name, teacher.email, teacher.login_alias].filter(Boolean).join(" ").toLowerCase().includes(keyword);
  });

  const { current: currentPage, rows: paged } = pageSlice(filtered, page, pageSize);
  const activeCount = teachers?.filter((t) => !t.banned).length ?? 0;
  const bannedCount = teachers ? teachers.length - activeCount : 0;

  return (
    <div className="grid min-w-0 gap-5">
      <PageHeading
        title="老师列表"
        detail="管理门店教练登录账号、带教学生分配与账号启用状态；名下仍有在档学生的老师需先停用再移交档案。"
        action={
          <Button onClick={() => openModal({ kind: "create" })}>
            <UserRoundPlus size={16} aria-hidden="true" />新增老师
          </Button>
        }
      />

      <Feedback message={error} />
      <Feedback message={notice} tone="success" />

      <section className="overflow-hidden rounded-[var(--radius-md)] bg-white shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--divider)] px-4 py-3.5 sm:px-6 sm:py-4">
          <div ref={filterRef} className="ui-indicator flex flex-wrap items-center gap-2" role="group" aria-label="按账号状态筛选">
            {([
              { id: "all", label: `全部 (${teachers?.length ?? 0})` },
              { id: "active", label: `启用 (${activeCount})` },
              { id: "banned", label: `已停用 (${bannedCount})` },
            ] as const).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={statusFilter === id}
                onClick={() => { setStatusFilter(id); setPage(1); }}
                className={"min-h-8 rounded-full px-3 py-1 text-xs font-medium transition-colors " +
                  (statusFilter === id ? "text-primary" : "text-muted hover:bg-surface-muted hover:text-ink")}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="w-full sm:w-72">
            <AppInput
              type="search"
              variant="pill"
              leadingIcon={<Search size={15} aria-hidden="true" />}
              value={query}
              onChange={(event) => { setQuery(event.target.value); setPage(1); }}
              placeholder="搜索姓名、邮箱或手机号/工号"
              aria-label="搜索老师"
            />
          </div>
        </div>

        {!teachers && !error && <p role="status" className="p-6 text-sm text-muted">正在读取老师账户…</p>}
        {teachers && filtered.length === 0 && (
          <div className="grid justify-items-center gap-2 p-10 text-center">
            <p className="text-base font-semibold text-ink">暂无匹配的老师账户</p>
            <p className="text-sm text-muted">可调整筛选条件或点击右上角「新增老师」开通账号。</p>
          </div>
        )}

        {filtered.length > 0 && (
          <>
            <div className="hidden overflow-x-auto overflow-y-hidden md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--divider)] text-xs font-medium text-muted">
                    <th className="px-6 py-3">教练信息</th>
                    <th className="px-3 py-3">登录别名</th>
                    <th className="px-3 py-3">名下学生数</th>
                    <th className="px-3 py-3">账号状态</th>
                    <th className="px-6 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--divider)]">
                  {paged.map((teacher) => (
                    <tr key={teacher.id} className="transition-colors hover:bg-surface-muted/45">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-sm font-medium text-primary">
                            {Array.from(teacher.name.trim())[0]}
                          </span>
                          <div className="min-w-0">
                            <p className="font-semibold text-ink">{teacher.name}</p>
                            <p className="truncate text-xs text-muted">{teacher.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-4 tabular-nums text-ink">
                        {teacher.login_alias || <span className="text-meta">未设置</span>}
                      </td>
                      <td className="px-3 py-4 tabular-nums font-semibold text-ink">
                        {teacher.student_count > 0 ? (
                          <Link
                            href={`/workspace/students?teacher=${encodeURIComponent(teacher.id)}`}
                            className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-medium text-primary hover:bg-primary-soft/70"
                          >
                            {teacher.student_count} 名
                          </Link>
                        ) : (
                          <span className="text-meta">0 名</span>
                        )}
                      </td>
                      <td className="px-3 py-4">
                        <Status tone={teacher.banned ? "neutral" : "green"}>{teacher.banned ? "已停用" : "启用"}</Status>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openModal({ kind: "edit", teacher })}
                            className="inline-flex min-h-8 items-center gap-1 rounded-full px-3 py-1 text-xs font-medium text-muted transition-colors hover:bg-primary-soft hover:text-primary"
                          >
                            <Pencil size={12} aria-hidden="true" />编辑
                          </button>
                          {teacher.student_count > 0 && (
                            <button
                              type="button"
                              onClick={() => openModal({ kind: "transfer", teacher })}
                              className="inline-flex min-h-8 items-center gap-1 rounded-full px-3 py-1 text-xs font-medium text-muted transition-colors hover:bg-secondary-soft hover:text-on-secondary-soft"
                            >
                              <ArrowRightLeft size={12} aria-hidden="true" />移交档案
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openModal({ kind: "toggle-ban", teacher })}
                            className={"inline-flex min-h-8 items-center gap-1 rounded-full px-3 py-1 text-xs font-medium text-muted transition-colors " +
                              (teacher.banned ? "hover:bg-success-soft hover:text-on-success-soft" : "hover:bg-warning-soft hover:text-on-warning-soft")}
                          >
                            {teacher.banned ? <CheckCircle2 size={12} aria-hidden="true" /> : <Ban size={12} aria-hidden="true" />}
                            {teacher.banned ? "启用" : "停用"}
                          </button>
                          <button
                            type="button"
                            onClick={() => openModal({ kind: "delete", teacher })}
                            title={teacher.student_count > 0 ? "名下已有学生档案，请先移交或改用停用" : "删除该老师账号"}
                            className={"inline-flex min-h-8 items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors " +
                              (teacher.student_count > 0 ? "text-outline hover:bg-surface-muted" : "text-muted hover:bg-error-soft hover:text-on-error-soft")}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            {teacher.student_count > 0 ? "删除（需先移交档案）" : "删除"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)] gap-3 p-4 md:hidden" role="region" aria-label="老师账号卡片列表">
              {paged.map((teacher) => (
                <article key={teacher.id} data-reveal="" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-[var(--radius-md)] bg-white p-4 shadow-[var(--shadow-card)]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-sm font-medium text-primary">
                        {Array.from(teacher.name.trim())[0]}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-ink">{teacher.name}</p>
                        <p className="truncate text-xs text-muted">{teacher.email}</p>
                      </div>
                    </div>
                    <Status tone={teacher.banned ? "neutral" : "green"}>{teacher.banned ? "已停用" : "启用"}</Status>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] bg-surface-muted/70 px-3 py-2 text-xs">
                    <span className="text-muted tabular-nums">别名：{teacher.login_alias || "未设置"}</span>
                    {teacher.student_count > 0 ? (
                      <Link
                        href={`/workspace/students?teacher=${encodeURIComponent(teacher.id)}`}
                        className="font-semibold text-primary hover:underline"
                      >
                        {teacher.student_count} 名学生 →
                      </Link>
                    ) : (
                      <span className="text-meta">0 名学生</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-[var(--divider)] pt-2">
                    <button
                      type="button"
                      onClick={() => openModal({ kind: "edit", teacher })}
                      className="inline-flex min-h-9 items-center gap-1 rounded-full bg-surface-muted px-3 py-1 text-xs font-medium text-ink"
                    >
                      <Pencil size={12} aria-hidden="true" />编辑
                    </button>
                    {teacher.student_count > 0 && (
                      <button
                        type="button"
                        onClick={() => openModal({ kind: "transfer", teacher })}
                        className="inline-flex min-h-9 items-center gap-1 rounded-full bg-secondary-soft px-3 py-1 text-xs font-medium text-on-secondary-soft"
                      >
                        <ArrowRightLeft size={12} aria-hidden="true" />移交档案
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openModal({ kind: "toggle-ban", teacher })}
                      className="inline-flex min-h-9 items-center gap-1 rounded-full bg-surface-muted px-3 py-1 text-xs font-medium text-ink"
                    >
                      {teacher.banned ? <CheckCircle2 size={12} aria-hidden="true" /> : <Ban size={12} aria-hidden="true" />}
                      {teacher.banned ? "启用" : "停用"}
                    </button>
                    <button
                      type="button"
                      onClick={() => openModal({ kind: "delete", teacher })}
                      className={"inline-flex min-h-9 items-center gap-1 rounded-full px-3 py-1 text-xs font-medium " +
                        (teacher.student_count > 0 ? "bg-surface-muted text-outline" : "bg-error-soft text-on-error-soft")}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                      {teacher.student_count > 0 ? "不可删" : "删除"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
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
        onOpenChange={(next) => { if (!next) closeModal(); }}
        closeLabel="关闭弹窗"
        preventClose={busy}
        title={modal ? (
          modal.kind === "create" ? "新增老师账户"
            : modal.kind === "edit" ? `编辑老师 · ${modal.teacher.name}`
              : modal.kind === "toggle-ban" ? (modal.teacher.banned ? "确认启用账号" : "确认停用账号")
                : modal.kind === "transfer" ? `移交学生档案 · ${modal.teacher.name}`
                  : "确认删除老师账户"
        ) : ""}
      >
        {modal && (
          <div className="grid gap-4">
            {modal.kind === "create" && (
              <form className="grid gap-3.5" onSubmit={(event) => void handleCreate(event)}>
                <Field label="老师姓名"><Input name="name" required maxLength={100} autoFocus /></Field>
                <Field label="登录邮箱"><Input name="email" type="email" required autoComplete="off" /></Field>
                <Field label="登录手机号或员工编号" hint="选填，开通后可用手机号、工号或邮箱登录。">
                  <Input name="login_alias" maxLength={64} autoComplete="off" />
                </Field>
                <Field label="初始密码" hint="使用 12–128 个字符。">
                  <Input name="password" passwordToggle required autoComplete="new-password" minLength={12} maxLength={128} />
                </Field>
                <Feedback message={dialogError} />
                <div className="flex justify-end gap-2 pt-2">
                  <Button kind="secondary" disabled={busy} onClick={closeModal}>取消</Button>
                  <Button type="submit" disabled={busy}>{busy ? "正在开通…" : "开通账户"}</Button>
                </div>
              </form>
            )}

            {modal.kind === "edit" && (
              <form className="grid gap-3.5" onSubmit={(event) => void handleEdit(event, modal.teacher)}>
                <Field label="老师姓名"><Input name="name" required maxLength={100} defaultValue={modal.teacher.name} autoFocus /></Field>
                <Field label="登录邮箱"><Input name="email" type="email" required defaultValue={modal.teacher.email} autoComplete="off" /></Field>
                <Field label="登录手机号或员工编号" hint="清空后仅保留邮箱登录。">
                  <Input name="login_alias" maxLength={64} defaultValue={modal.teacher.login_alias ?? ""} autoComplete="off" />
                </Field>
                <Field label={<span className="inline-flex items-center gap-1"><KeyRound size={14} aria-hidden="true" />重置密码（选填）</span>} hint="留空表示保持原密码；填写则需 12–128 个字符。">
                  <Input name="password" passwordToggle minLength={12} maxLength={128} autoComplete="new-password" placeholder="不修改请留空" />
                </Field>
                <Feedback message={dialogError} />
                <div className="flex justify-end gap-2 pt-2">
                  <Button kind="secondary" disabled={busy} onClick={closeModal}>取消</Button>
                  <Button type="submit" disabled={busy}>{busy ? "正在保存…" : "保存修改"}</Button>
                </div>
              </form>
            )}

            {modal.kind === "toggle-ban" && (
              <div className="grid gap-4">
                <p className="text-sm leading-6 text-muted">
                  {modal.teacher.banned
                    ? `启用「${modal.teacher.name}」后，该老师可重新登录并操作自己建档的 ${modal.teacher.student_count} 名学生。`
                    : `停用「${modal.teacher.name}」后，系统将立即注销其当前登录会话并禁止再次登录；名下 ${modal.teacher.student_count} 名学生的历史档案与评估报告仍将完整保留供管理员查看。`}
                </p>
                <Feedback message={dialogError} />
                <div className="flex justify-end gap-2">
                  <Button kind="secondary" disabled={busy} onClick={closeModal}>取消</Button>
                  <Button disabled={busy} onClick={() => void handleToggleBan(modal.teacher)}>
                    {busy ? "处理中…" : modal.teacher.banned ? "确认启用" : "确认停用"}
                  </Button>
                </div>
              </div>
            )}

            {modal.kind === "transfer" && (() => {
              const candidates = (teachers ?? []).filter((t) => t.id !== modal.teacher.id && !t.banned);
              return (
                <form className="grid gap-4" onSubmit={(event) => void handleTransfer(event, modal.teacher)}>
                  <p className="text-sm leading-6 text-muted">
                    将「{modal.teacher.name}」名下的 <strong className="text-ink">{modal.teacher.student_count} 名</strong>学生档案及其历史评估、照片与分享授权一并移交给其他启用中的教练继续跟进。
                  </p>
                  {candidates.length === 0 ? (
                    <Feedback message="暂无其他启用中的老师账户，请先新增或启用一名老师后再执行移交。" />
                  ) : (
                    <Field label="接收档案的目标老师">
                      <AppSelect
                        ariaLabel="接收档案的目标老师"
                        value={transferTargetId}
                        disabled={busy}
                        onValueChange={setTransferTargetId}
                        options={candidates.map((t) => ({
                          value: t.id,
                          label: `${t.name}（当前 ${t.student_count} 名学生）`,
                        }))}
                      />
                    </Field>
                  )}
                  <Feedback message={dialogError} />
                  <div className="flex justify-end gap-2">
                    <Button kind="secondary" disabled={busy} onClick={closeModal}>取消</Button>
                    <Button type="submit" disabled={busy || candidates.length === 0 || !transferTargetId}>
                      {busy ? "正在移交…" : "确认移交"}
                    </Button>
                  </div>
                </form>
              );
            })()}

            {modal.kind === "delete" && (
              <div className="grid gap-4">
                {modal.teacher.student_count > 0 ? (
                  <p className="rounded-xl border border-warning/25 bg-warning-soft p-3.5 text-sm leading-6 text-on-warning-soft">
                    老师「{modal.teacher.name}」名下仍有 {modal.teacher.student_count} 名学生档案，为防止历史评估照片与训练计划丢失，请改用「停用账号」或先移交档案后再删除。
                  </p>
                ) : (
                  <p className="text-sm leading-6 text-muted">
                    确定要永久删除老师「{modal.teacher.name}」（{modal.teacher.email}）吗？此操作不可撤销。
                  </p>
                )}
                <Feedback message={dialogError} />
                <div className="flex flex-wrap justify-end gap-2">
                  <Button kind="secondary" disabled={busy} onClick={closeModal}>关闭</Button>
                  {modal.teacher.student_count > 0 ? (
                    <Button disabled={busy} onClick={() => openModal({ kind: "transfer", teacher: modal.teacher })}>
                      前往移交档案
                    </Button>
                  ) : (
                    <Button disabled={busy} onClick={() => void handleDelete(modal.teacher)}>
                      {busy ? "正在删除…" : "确认删除"}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </AppDialog>
    </div>
  );
}

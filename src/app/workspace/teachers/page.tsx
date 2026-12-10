"use client";

import Link from "next/link";
import { Ban, CheckCircle2, KeyRound, Pencil, Search, Trash2, UserRoundPlus, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { StaffUser } from "@/lib/contracts";
import { useStaffAccount } from "@/components/staff/account";
import { errorMessage, request, send } from "@/components/staff/request";
import { Button, Feedback, Field, Input, PageHeading, Status } from "@/components/staff/ui";

type TeacherAccount = StaffUser & {
  loginAlias: string | null;
  banned: boolean;
  studentCount: number;
  createdAt: string;
};

type ModalState =
  | { kind: "create" }
  | { kind: "edit"; teacher: TeacherAccount }
  | { kind: "toggle-ban"; teacher: TeacherAccount }
  | { kind: "delete"; teacher: TeacherAccount };

export default function TeachersPage() {
  const admin = useStaffAccount().role === "admin";
  const [teachers, setTeachers] = useState<TeacherAccount[]>();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "banned">("all");
  const [modal, setModal] = useState<ModalState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialogError, setDialogError] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!admin) return;
    const controller = new AbortController();
    request<{ teachers: TeacherAccount[] }>("/api/teachers", { signal: controller.signal })
      .then((result) => setTeachers(result.teachers))
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [admin]);

  useEffect(() => {
    if (modal && !dialogRef.current?.open) {
      dialogRef.current?.showModal();
    }
  }, [modal]);

  function openModal(next: ModalState) {
    setDialogError("");
    setModal(next);
  }

  function closeModal() {
    if (busy) return;
    dialogRef.current?.close();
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
        loginAlias: String(form.get("loginAlias") ?? "").trim(),
      });
      setTeachers((current) => [user, ...(current ?? [])]);
      setNotice(`已开通老师账户：${user.name}（${user.email}）`);
      dialogRef.current?.close();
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
      loginAlias: String(form.get("loginAlias") ?? "").trim() || null,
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
      dialogRef.current?.close();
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
      dialogRef.current?.close();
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
      dialogRef.current?.close();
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
    return [teacher.name, teacher.email, teacher.loginAlias].filter(Boolean).join(" ").toLowerCase().includes(keyword);
  });

  const activeCount = teachers?.filter((t) => !t.banned).length ?? 0;
  const bannedCount = teachers ? teachers.length - activeCount : 0;

  return (
    <div className="grid min-w-0 gap-5">
      <PageHeading
        title="老师列表"
        detail="新增、编辑教练登录账号、重置密码、停用/启用以及清理无学生档案的空账号。"
        action={
          <Button onClick={() => openModal({ kind: "create" })}>
            <UserRoundPlus size={16} aria-hidden="true" />新增老师
          </Button>
        }
      />

      <Feedback message={error} />
      <Feedback message={notice} tone="success" />

      <section className="overflow-hidden rounded-[var(--radius-md)] bg-white shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--divider)] px-6 py-4">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="按账号状态筛选">
            {([
              { id: "all", label: `全部 (${teachers?.length ?? 0})` },
              { id: "active", label: `正常 (${activeCount})` },
              { id: "banned", label: `已停用 (${bannedCount})` },
            ] as const).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={statusFilter === id}
                onClick={() => setStatusFilter(id)}
                className={"rounded-full px-3 py-1 text-xs font-medium transition-colors " +
                  (statusFilter === id ? "bg-primary-soft text-primary" : "text-muted hover:bg-surface-muted hover:text-ink")}
              >
                {label}
              </button>
            ))}
          </div>

          <label className="relative flex w-full items-center sm:w-72">
            <Search size={15} className="pointer-events-none absolute left-3 text-outline" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索姓名、邮箱或手机号/工号"
              aria-label="搜索老师"
              className="w-full rounded-full border border-border bg-white py-2 pl-9 pr-3 text-sm text-ink placeholder:text-outline focus:border-primary focus:outline-none"
            />
          </label>
        </div>

        {!teachers && !error && <p role="status" className="p-6 text-sm text-muted">正在读取老师账户…</p>}
        {teachers && filtered.length === 0 && (
          <div className="grid justify-items-center gap-2 p-10 text-center">
            <p className="text-base font-semibold text-ink">暂无匹配的老师账户</p>
            <p className="text-sm text-muted">可调整筛选条件或点击右上角「新增老师」开通账号。</p>
          </div>
        )}

        {filtered.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--divider)] text-xs font-medium text-muted">
                  <th className="px-6 py-3">教练信息</th>
                  <th className="px-3 py-3">手机号 / 工号别名</th>
                  <th className="px-3 py-3">名下学生</th>
                  <th className="px-3 py-3">账号状态</th>
                  <th className="px-6 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--divider)]">
                {filtered.map((teacher) => (
                  <tr key={teacher.id} className="transition-colors hover:bg-surface-muted/45">
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary-soft text-sm font-medium text-on-secondary-soft">
                          {Array.from(teacher.name.trim())[0]}
                        </span>
                        <div className="min-w-0">
                          <p className="font-semibold text-ink">{teacher.name}</p>
                          <p className="truncate text-xs text-muted">{teacher.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-4 tabular-nums text-ink">
                      {teacher.loginAlias || <span className="text-outline">未设置</span>}
                    </td>
                    <td className="px-3 py-4 tabular-nums font-semibold text-ink">
                      {teacher.studentCount > 0 ? (
                        <Link
                          href={`/workspace/students?teacher=${encodeURIComponent(teacher.id)}`}
                          className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-medium text-primary hover:bg-primary-soft/70"
                        >
                          {teacher.studentCount} 名
                        </Link>
                      ) : (
                        <span className="text-outline">0 名</span>
                      )}
                    </td>
                    <td className="px-3 py-4">
                      <Status tone={teacher.banned ? "neutral" : "green"}>{teacher.banned ? "已停用" : "正常"}</Status>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openModal({ kind: "edit", teacher })}
                          className={"inline-flex min-h-8 items-center gap-1 rounded-full px-3 py-1 text-xs font-medium text-muted transition-colors hover:bg-primary-soft hover:text-primary"}
                        >
                          <Pencil size={12} aria-hidden="true" />编辑
                        </button>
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
                          title={teacher.studentCount > 0 ? "名下已有学生档案，请改用停用" : "删除该老师账号"}
                          className={"inline-flex min-h-8 items-center gap-1 rounded-full px-3 py-1 text-xs font-medium text-muted transition-colors hover:bg-error-soft hover:text-on-error-soft"}
                        >
                          <Trash2 size={12} aria-hidden="true" />删除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <dialog
        ref={dialogRef}
        onClose={closeModal}
        onCancel={(event) => { if (busy) event.preventDefault(); }}
        className="m-auto w-[min(30rem,calc(100%-2rem))] rounded-[var(--radius-md)] border border-line bg-white p-6 text-ink shadow-xl backdrop:bg-ink/50"
      >
        {modal && (
          <div className="grid gap-4">
            <header className="flex items-center justify-between gap-2">
              <h2 className="font-[family-name:var(--display-font)] text-lg font-semibold text-ink">
                {modal.kind === "create" ? "新增老师账户"
                  : modal.kind === "edit" ? `编辑老师 · ${modal.teacher.name}`
                    : modal.kind === "toggle-ban" ? (modal.teacher.banned ? "确认启用账号" : "确认停用账号")
                      : "确认删除老师账户"}
              </h2>
              <button type="button" aria-label="关闭弹窗" disabled={busy} onClick={closeModal}
                className="grid size-8 place-items-center rounded-full bg-surface-muted text-ink hover:bg-line">
                <X size={16} aria-hidden="true" />
              </button>
            </header>

            {modal.kind === "create" && (
              <form className="grid gap-3.5" onSubmit={(event) => void handleCreate(event)}>
                <Field label="老师姓名"><Input name="name" required maxLength={100} autoFocus /></Field>
                <Field label="登录邮箱"><Input name="email" type="email" required autoComplete="off" /></Field>
                <Field label="登录手机号或员工编号" hint="选填，开通后可用手机号、工号或邮箱登录。">
                  <Input name="loginAlias" maxLength={64} autoComplete="off" />
                </Field>
                <Field label="初始密码" hint="使用 12–128 个字符。">
                  <Input name="password" type="password" required autoComplete="new-password" minLength={12} maxLength={128} />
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
                  <Input name="loginAlias" maxLength={64} defaultValue={modal.teacher.loginAlias ?? ""} autoComplete="off" />
                </Field>
                <Field label={<span className="inline-flex items-center gap-1"><KeyRound size={14} aria-hidden="true" />重置密码（选填）</span>} hint="留空表示保持原密码；填写则需 12–128 个字符。">
                  <Input name="password" type="password" minLength={12} maxLength={128} autoComplete="new-password" placeholder="不修改请留空" />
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
                    ? `启用「${modal.teacher.name}」后，该老师可重新登录并操作自己建档的 ${modal.teacher.studentCount} 名学生。`
                    : `停用「${modal.teacher.name}」后，系统将立即注销其当前登录会话并禁止再次登录；名下 ${modal.teacher.studentCount} 名学生的历史档案与评估报告仍将完整保留供管理员查看。`}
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

            {modal.kind === "delete" && (
              <div className="grid gap-4">
                {modal.teacher.studentCount > 0 ? (
                  <p className="rounded-xl border border-warning/25 bg-warning-soft p-3.5 text-sm leading-6 text-on-warning-soft">
                    老师「{modal.teacher.name}」名下仍有 {modal.teacher.studentCount} 名学生档案，为防止历史评估照片与训练计划丢失，请改用「停用账号」。
                  </p>
                ) : (
                  <p className="text-sm leading-6 text-muted">
                    确定要永久删除老师「{modal.teacher.name}」（{modal.teacher.email}）吗？此操作不可撤销。
                  </p>
                )}
                <Feedback message={dialogError} />
                <div className="flex justify-end gap-2">
                  <Button kind="secondary" disabled={busy} onClick={closeModal}>关闭</Button>
                  {modal.teacher.studentCount === 0 && (
                    <Button disabled={busy} onClick={() => void handleDelete(modal.teacher)}>
                      {busy ? "正在删除…" : "确认删除"}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </dialog>
    </div>
  );
}

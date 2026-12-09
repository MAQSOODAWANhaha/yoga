"use client";

import { UserRoundPlus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { StaffUser } from "@/lib/contracts";
import { useStaffAccount } from "@/components/staff/account";
import { errorMessage, request, send } from "@/components/staff/request";
import { Button, buttonClass, Empty, Feedback, Field, Input, PageHeading, Panel } from "@/components/staff/ui";
import styles from "../admin.module.css";

type TeacherAccount = StaffUser & { loginAlias: string | null };

export default function TeachersPage() {
  const admin = useStaffAccount().role === "admin";
  const [teachers, setTeachers] = useState<TeacherAccount[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!admin) return;
    const controller = new AbortController();
    request<{ teachers: TeacherAccount[] }>("/api/teachers", { signal: controller.signal })
      .then((result) => setTeachers(result.teachers))
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [admin]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { user } = await send<{ user: TeacherAccount }>("/api/teachers", "POST", {
        name: String(form.get("name")).trim(),
        email: String(form.get("email")).trim(),
        password: String(form.get("password")),
        loginAlias: String(form.get("loginAlias")).trim(),
      });
      setTeachers((current) => [user, ...(current ?? [])]);
      setNotice("已开通老师账户：" + user.email);
      element.reset();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  if (!admin) return <Feedback message="只有管理员可以管理老师账户。" />;
  return (
    <>
      <PageHeading title="老师账户" detail="管理老师的工作台登录账户。" action={
        <a href="#teacher-create" className={buttonClass()}><UserRoundPlus size={17} aria-hidden="true" /> 开通老师账户</a>
      } />
      <Feedback message={error} />
      <Feedback message={notice} tone="success" />
      <div className={styles.accountGrid}>
        <Panel title="已开通老师">
          {!teachers && !error && <p role="status" className="p-[var(--panel-pad)] text-sm text-muted">正在读取账户…</p>}
          {teachers?.length === 0 && <Empty title="暂无老师账户" />}
          {!!teachers?.length && (
            <ul className={styles.people}>
              {teachers.map((teacher) => (
                <li key={teacher.id}>
                  <span className={styles.personMark} aria-hidden="true">{teacher.name.trim().slice(0, 1)}</span>
                  <div><strong>{teacher.name}</strong><p>{teacher.email}</p>{teacher.loginAlias && <p>{teacher.loginAlias}</p>}</div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <div id="teacher-create" className={styles.create}>
          <Panel title="开通老师账户">
            <form className="grid gap-4 p-[var(--panel-pad)]" onSubmit={create}>
              <Field label="老师姓名"><Input name="name" required maxLength={100} /></Field>
              <Field label="登录邮箱"><Input id="teacher-email" name="email" type="email" required autoComplete="off" /></Field>
              <Field label="登录手机号或员工编号" hint="选填，开通后也可用邮箱登录。">
                <Input name="loginAlias" maxLength={64} autoComplete="off" />
              </Field>
              <Field label="初始密码" hint="使用 12–128 个字符。">
                <Input name="password" type="password" required autoComplete="new-password" minLength={12} maxLength={128} />
              </Field>
              <div><Button disabled={busy} type="submit">{busy ? "正在开通…" : "开通账户"}</Button></div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}

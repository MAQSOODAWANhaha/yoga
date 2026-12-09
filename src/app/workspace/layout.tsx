"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Accessibility, ClipboardList, LogOut, Settings, UserRound, UsersRound, UserRoundCog, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { StaffUser } from "@/lib/contracts";
import { AccountContext } from "@/components/staff/account";
import { errorMessage, request, RequestError, send } from "@/components/staff/request";
import { StudioWorkspaceBar, studioSectionHref } from "@/components/staff/studio-workspace-bar";
import { Feedback } from "@/components/staff/ui";
import styles from "./workspace-shell.module.css";

type StudentTask = "plan" | "share" | "publication";

function WorkspaceNavigation({ account, dossier, task, onProfile }: {
  account: StaffUser;
  dossier?: string;
  task?: StudentTask;
  onProfile: () => void;
}) {
  const current = task === "plan" ? "plan" : task === "publication" ? "assessment" : undefined;
  const share = dossier ? (
    <Link className={styles.share} href={`${dossier}/share`} aria-current={task === "share" ? "page" : undefined}>学生分享</Link>
  ) : undefined;

  return (
    <>
      <StudioWorkspaceBar account={account} current={current} dossier={dossier} action={share} onProfile={onProfile} />
      <header className={styles.mobileHeader}>
        <div className={styles.mobileHeaderInner}>
          <Link href="/workspace" className={styles.mobileBrand}>
            <span className={styles.mark}><Accessibility size={19} aria-hidden="true" /></span>
            <span>
              <strong>禅逸瑜伽</strong>
              <small>{account.name} · {account.role === "admin" ? "管理工作台" : "教练工作台"}</small>
            </span>
          </Link>
          {share}
        </div>
      </header>
      <nav className={styles.mobileNavigation} aria-label="手机端底部导航" data-dossier={dossier ? true : undefined}>
        <Link href={studioSectionHref("students")}><UsersRound size={20} aria-hidden="true" />档案</Link>
        <Link href={studioSectionHref("assessment", dossier)} aria-current={current === "assessment" ? "page" : undefined}>
          <Accessibility size={20} aria-hidden="true" />评估
        </Link>
        {dossier && <Link href={studioSectionHref("plan", dossier)} aria-current={current === "plan" ? "page" : undefined}>
          <ClipboardList size={20} aria-hidden="true" />方案
        </Link>}
        <button type="button" onClick={onProfile}><UserRound size={20} aria-hidden="true" />我的</button>
      </nav>
    </>
  );
}

function WorkspaceShell({ account, dossier, task, children }: { account: StaffUser; dossier?: string; task?: StudentTask; children: ReactNode }) {
  const accountDialog = useRef<HTMLDialogElement>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const admin = account.role === "admin";

  async function signOut() {
    setSignOutError("");
    setSigningOut(true);
    try {
      await send("/api/auth/sign-out", "POST", {});
      window.location.replace("/login");
    } catch (cause) {
      setSignOutError(errorMessage(cause));
      setSigningOut(false);
    }
  }

  return (
    <div className={styles.shell}>
      <WorkspaceNavigation account={account} dossier={dossier} task={task} onProfile={() => accountDialog.current?.showModal()} />
      <main className={styles.content}>{children}</main>
      <dialog ref={accountDialog} className={styles.dialog} aria-labelledby="workspace-account-heading"
        onClose={() => setSignOutError("")} onCancel={(event) => { if (signingOut) event.preventDefault(); }}>
        <header>
          <h2 id="workspace-account-heading">我的</h2>
          <form method="dialog">
            <button className={styles.close} type="submit" aria-label="关闭" disabled={signingOut}><X size={18} aria-hidden="true" /></button>
          </form>
        </header>
        <div className={styles.account}>
          <div><strong>{account.name}</strong><p>{admin ? "管理员" : "老师"}</p></div>
          {admin && <>
            <Link href="/workspace/teachers" onClick={() => accountDialog.current?.close()}>
              <UserRoundCog size={18} aria-hidden="true" />老师账户
            </Link>
            <Link href="/workspace/settings" onClick={() => accountDialog.current?.close()}>
              <Settings size={18} aria-hidden="true" />服务配置
            </Link>
          </>}
          <Feedback message={signOutError} />
          <button type="button" onClick={() => void signOut()} disabled={signingOut}>
            <LogOut size={16} aria-hidden="true" />{signingOut ? "正在退出…" : "退出登录"}
          </button>
        </div>
      </dialog>
    </div>
  );
}

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [account, setAccount] = useState<StaffUser | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    request<{ user: StaffUser }>("/api/me", { signal: controller.signal })
      .then(({ user }) => setAccount(user))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof RequestError && cause.status === 401) window.location.replace("/login");
        else setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, []);

  if (!account) return (
    <main className={styles.content}>
      {error ? <Feedback message={error} /> : <p role="status">正在加载工作台…</p>}
    </main>
  );

  const standalone = pathname === "/workspace" || /^\/workspace\/students\/[^/]+\/(?:preview|intake\/[^/]+)$/.test(pathname);
  const recordTask = /^(\/workspace\/students\/[^/]+)\/(plan|share|publication\/[^/]+)$/.exec(pathname);
  const dossier = recordTask?.[1];
  const task = recordTask?.[2].startsWith("publication/") ? "publication" : recordTask?.[2] as StudentTask | undefined;
  return (
    <AccountContext.Provider value={account}>
      {standalone ? children : <WorkspaceShell account={account} dossier={dossier} task={task}>{children}</WorkspaceShell>}
    </AccountContext.Provider>
  );
}

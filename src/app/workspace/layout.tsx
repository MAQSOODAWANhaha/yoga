"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Accessibility, LogOut, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { StaffUser } from "@/lib/contracts";
import { AccountContext, ProfileMenuContext, WorkspaceBarActionContext, type WorkspaceBarAction } from "@/components/staff/account";
import { errorMessage, request, RequestError, send } from "@/components/staff/request";
import { roleSections, StudioWorkspaceBar, type StudioSection } from "@/components/staff/studio-workspace-bar";
import { Feedback } from "@/components/staff/ui";
import styles from "./workspace-shell.module.css";

function sectionForPath(pathname: string, role: StaffUser["role"]): StudioSection {
  if (pathname.startsWith("/workspace/overview")) return "overview";
  if (pathname.startsWith("/workspace/teachers")) return "teachers";
  if (pathname.startsWith("/workspace/settings")) return "settings";
  if (pathname.startsWith("/workspace/assessment") || /^\/workspace\/students\/[^/]+\/intake(?:\/|$)/.test(pathname)) {
    return role === "admin" ? "students" : "assessment";
  }
  if (role === "admin" && pathname === "/workspace") return "teachers";
  return "students";
}

function WorkspaceNavigation({ account, current, dossier, immersive, barAction, onProfile }: {
  account: StaffUser;
  current: StudioSection;
  dossier?: string;
  immersive: boolean;
  barAction: WorkspaceBarAction;
  onProfile: () => void;
}) {
  const items = roleSections(account.role);
  const homeHref = account.role === "admin" ? "/workspace/teachers" : "/workspace";
  const share = dossier && account.role === "teacher" ? (
    <Link className={styles.share} href={`${dossier}/share`} aria-current="page">学生分享</Link>
  ) : undefined;
  const desktopAction = barAction?.node ?? share;
  const desktopPrimary = Boolean(barAction?.primary);

  const dispatchResetDirectory = (section: StudioSection) => {
    if (section === "students") {
      window.dispatchEvent(new CustomEvent("yoga:reset-directory"));
    }
  };

  return (
    <>
      <StudioWorkspaceBar
        account={account}
        current={current}
        action={desktopAction}
        primary={desktopPrimary}
        onItemClick={dispatchResetDirectory}
        onProfile={onProfile}
      />
      {!immersive && (
        <>
          <header className={styles.mobileHeader}>
            <div className={styles.mobileHeaderInner}>
              <Link href={homeHref} className={styles.mobileBrand}>
                <span className={styles.mark}><Accessibility size={19} aria-hidden="true" /></span>
                <span>
                  <strong>禅逸瑜伽</strong>
                  <small>{account.role === "admin" ? "管理工作台" : "教练工作台"}</small>
                </span>
              </Link>
              <div className={styles.mobileActions}>
                {share}
                <button type="button" className={styles.mobileProfile} aria-label="我的" onClick={onProfile}>
                  <span aria-hidden="true">{Array.from(account.name.trim())[0]}</span>
                  <span>{account.name}</span>
                </button>
              </div>
            </div>
          </header>
          <nav
            className={styles.mobileNavigation}
            data-cols={items.length}
            aria-label="手机端底部导航"
          >
            {items.map(({ id, mobileLabel, href, icon: Icon }) => (
              <Link key={id} href={href} aria-current={current === id ? "page" : undefined} onClick={() => dispatchResetDirectory(id)}>
                <Icon size={20} aria-hidden="true" />{mobileLabel}
              </Link>
            ))}
          </nav>
        </>
      )}
    </>
  );
}

function WorkspaceAccountDialog({ account, dialogRef }: {
  account: StaffUser;
  dialogRef: React.RefObject<HTMLDialogElement | null>;
}) {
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
    <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="workspace-account-heading"
      onClose={() => setSignOutError("")} onCancel={(event) => { if (signingOut) event.preventDefault(); }}>
      <header>
        <h2 id="workspace-account-heading">我的</h2>
        <form method="dialog">
          <button className={styles.close} type="submit" aria-label="关闭" disabled={signingOut}><X size={18} aria-hidden="true" /></button>
        </form>
      </header>
      <div className={styles.account}>
        <div><strong>{account.name}</strong><p>{admin ? "管理员" : "老师"} · {account.email}</p></div>
        <Feedback message={signOutError} />
        <button type="button" onClick={() => void signOut()} disabled={signingOut}>
          <LogOut size={16} aria-hidden="true" />{signingOut ? "正在退出…" : "退出登录"}
        </button>
      </div>
    </dialog>
  );
}

function WorkspaceShell({ account, current, dossier, immersive, barAction, onProfile, children }: {
  account: StaffUser;
  current: StudioSection;
  dossier?: string;
  immersive: boolean;
  barAction: WorkspaceBarAction;
  onProfile: () => void;
  children: ReactNode;
}) {
  return (
    <div className={styles.shell}>
      <WorkspaceNavigation
        account={account}
        current={current}
        dossier={dossier}
        immersive={immersive}
        barAction={barAction}
        onProfile={onProfile}
      />
      {immersive ? children : <main className={styles.content}>{children}</main>}
    </div>
  );
}

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [account, setAccount] = useState<StaffUser | null>(null);
  const [error, setError] = useState("");
  const [barAction, setBarAction] = useState<WorkspaceBarAction>(null);
  const accountDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    request<{ user: StaffUser }>("/api/me", { signal: controller.signal })
      .then(({ user }) => setAccount(user))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof RequestError && cause.status === 401) {
          const currentPath = window.location.pathname;
          const target = currentPath && currentPath !== "/workspace" && currentPath.startsWith("/workspace")
            ? `/login?next=${encodeURIComponent(currentPath + window.location.search)}`
            : "/login";
          window.location.replace(target);
        } else {
          setError(errorMessage(cause));
        }
      });
    return () => controller.abort();
  }, []);

  if (!account) return (
    <main className={styles.content}>
      {error ? <Feedback message={error} /> : <p role="status">正在加载工作台…</p>}
    </main>
  );

  const openProfile = () => accountDialog.current?.showModal();
  const immersive = pathname === "/workspace/assessment/new"
    || /^\/workspace\/students\/[^/]+\/(?:preview|report|intake\/[^/]+)$/.test(pathname);
  const recordTask = /^(\/workspace\/students\/[^/]+)\/(share|publication\/[^/]+)$/.exec(pathname);
  const dossier = recordTask?.[1];
  const current = sectionForPath(pathname, account.role);
  return (
    <AccountContext.Provider value={account}>
      <ProfileMenuContext.Provider value={openProfile}>
        <WorkspaceBarActionContext.Provider value={setBarAction}>
          <WorkspaceShell
            account={account}
            current={current}
            dossier={dossier}
            immersive={immersive}
            barAction={barAction}
            onProfile={openProfile}
          >
            {children}
          </WorkspaceShell>
          <WorkspaceAccountDialog account={account} dialogRef={accountDialog} />
        </WorkspaceBarActionContext.Provider>
      </ProfileMenuContext.Provider>
    </AccountContext.Provider>
  );
}

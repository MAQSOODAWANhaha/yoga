"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { LotusMark } from "@/components/ui/lotus-mark";
import type { StaffUser } from "@/lib/contracts";
import type { LeadReminderSummary } from "@/lib/leads";
import { errorMessage, request, send } from "@/lib/request";
import { AccountContext, ProfileMenuContext, WorkspaceBarActionContext, type WorkspaceBarAction } from "@/components/staff/account";
import { roleSections, StudioWorkspaceBar, type StudioSection } from "@/components/staff/studio-workspace-bar";
import { AppDialog, Feedback } from "@/components/staff/ui";
import styles from "@/app/workspace/workspace-shell.module.css";

function sectionForPath(pathname: string, role: StaffUser["role"]): StudioSection {
  if (pathname.startsWith("/workspace/overview")) return "overview";
  if (pathname.startsWith("/workspace/leads")) return "leads";
  if (pathname.startsWith("/workspace/teachers")) return "teachers";
  if (pathname.startsWith("/workspace/settings")) return "settings";
  if (pathname.startsWith("/workspace/assessment") || /^\/workspace\/students\/[^/]+\/intake(?:\/|$)/.test(pathname)) {
    return role === "admin" ? "students" : "assessment";
  }
  if (role === "admin" && pathname === "/workspace") return "overview";
  return "students";
}

function WorkspaceNavigation({ account, current, dossier, immersive, barAction, leadReminder, onProfile }: {
  account: StaffUser;
  current: StudioSection;
  dossier?: string;
  immersive: boolean;
  barAction: WorkspaceBarAction;
  leadReminder?: LeadReminderSummary;
  onProfile: () => void;
}) {
  const items = roleSections(account.role);
  const homeHref = account.role === "admin" ? "/workspace/overview" : "/workspace";
  const share = dossier && account.role === "teacher" ? (
    <Link className={styles.share} href={`${dossier}/share`} aria-current="page">学生分享</Link>
  ) : undefined;
  const desktopAction = barAction?.node ?? share;
  const desktopPrimary = Boolean(barAction?.primary);
  const dueCount = leadReminder?.due_count ?? 0;
  const hasHighOverdue = (leadReminder?.high_overdue_count ?? 0) > 0;

  const dispatchResetDirectory = (section: StudioSection) => {
    if (section === "students") {
      window.dispatchEvent(new CustomEvent("yoga:reset-directory"));
    } else if (section === "leads") {
      window.dispatchEvent(new CustomEvent("yoga:reset-leads"));
    }
  };

  return (
    <>
      <StudioWorkspaceBar
        account={account}
        current={current}
        action={desktopAction}
        primary={desktopPrimary}
        leadReminder={leadReminder}
        onItemClick={dispatchResetDirectory}
        onProfile={onProfile}
      />
      {!immersive && (
        <>
          <header className={styles.mobileHeader}>
            <div className={styles.mobileHeaderInner}>
              <Link href={homeHref} className={styles.mobileBrand}>
                <span className={styles.mark}><LotusMark size={19} /></span>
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
            {items.map(({ id, mobileLabel, href, icon: Icon }) => {
              const showBadge = id === "leads" && dueCount > 0;
              return (
                <Link key={id} href={href} aria-current={current === id ? "page" : undefined} onClick={() => dispatchResetDirectory(id)}>
                  <span className={styles.mobileNavIcon}>
                    <Icon size={20} aria-hidden="true" />
                    {showBadge && (
                      <span className={styles.mobileNavBadge} data-urgent={hasHighOverdue || undefined}>
                        {dueCount > 99 ? "99+" : dueCount}
                      </span>
                    )}
                  </span>
                  <span>{mobileLabel}</span>
                </Link>
              );
            })}
          </nav>
        </>
      )}
    </>
  );
}

function WorkspaceAccountDialog({ account, open, onOpenChange }: {
  account: StaffUser;
  open: boolean;
  onOpenChange: (open: boolean) => void;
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
    <AppDialog
      open={open}
      onOpenChange={(next) => {
        if (!signingOut) {
          if (!next) setSignOutError("");
          onOpenChange(next);
        }
      }}
      title="我的"
      maxWidthClass="max-w-[30rem]"
    >
      <div className={styles.account}>
        <div><strong>{account.name}</strong><p>{admin ? "管理员" : "老师"} · {account.email}</p></div>
        <Feedback message={signOutError} />
        <button type="button" onClick={() => void signOut()} disabled={signingOut}>
          <LogOut size={16} aria-hidden="true" />{signingOut ? "正在退出…" : "退出登录"}
        </button>
      </div>
    </AppDialog>
  );
}

export function WorkspaceShell({ account, children }: { account: StaffUser; children: ReactNode }) {
  const pathname = usePathname();
  const [barAction, setBarAction] = useState<WorkspaceBarAction>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [leadReminder, setLeadReminder] = useState<LeadReminderSummary>();

  useEffect(() => {
    const controller = new AbortController();
    const fetchReminder = (signal?: AbortSignal) => {
      void request<LeadReminderSummary>("/api/leads/reminder-summary", { signal })
        .then((summary) => { if (!signal?.aborted) setLeadReminder(summary); })
        .catch(() => {});
    };
    fetchReminder(controller.signal);
    const onLeadsChanged = () => { fetchReminder(); };
    window.addEventListener("yoga:leads-changed", onLeadsChanged);
    return () => {
      controller.abort();
      window.removeEventListener("yoga:leads-changed", onLeadsChanged);
    };
  }, [pathname]);

  const openProfile = () => setAccountOpen(true);
  const immersive = pathname === "/workspace/assessment/new"
    || /^\/workspace\/students\/[^/]+\/(?:preview|intake\/[^/]+)$/.test(pathname);
  const recordTask = /^(\/workspace\/students\/[^/]+)\/share$/.exec(pathname);
  const dossier = recordTask?.[1];
  const current = sectionForPath(pathname, account.role);

  return (
    <AccountContext.Provider value={account}>
      <ProfileMenuContext.Provider value={openProfile}>
        <WorkspaceBarActionContext.Provider value={setBarAction}>
          <div className={styles.shell}>
            <WorkspaceNavigation
              account={account}
              current={current}
              dossier={dossier}
              immersive={immersive}
              barAction={barAction}
              leadReminder={leadReminder}
              onProfile={openProfile}
            />
            {immersive ? children : <main className={styles.content}>{children}</main>}
          </div>
          <WorkspaceAccountDialog account={account} open={accountOpen} onOpenChange={setAccountOpen} />
        </WorkspaceBarActionContext.Provider>
      </ProfileMenuContext.Provider>
    </AccountContext.Provider>
  );
}

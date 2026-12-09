import { Accessibility, Camera, ClipboardList, UsersRound } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { StaffUser } from "@/lib/contracts";
import styles from "./studio-workspace-bar.module.css";

const sections = [
  { id: "students", label: "学生档案", icon: UsersRound },
  { id: "assessment", label: "体态评估", icon: Camera },
  { id: "plan", label: "训练方案", icon: ClipboardList },
] as const;

type StudioSection = typeof sections[number]["id"];

export function studioSectionHref(section: StudioSection, dossier?: string) {
  if (section === "students") return "/workspace";
  if (!dossier) return `/workspace?section=${section}`;
  return section === "plan" ? `${dossier}/plan` : `${dossier}/preview`;
}

export function StudioWorkspaceBar({ account, current, dossier, action, primary, onNavigate, onProfile }: {
  account: StaffUser;
  current?: StudioSection;
  dossier?: string;
  action?: ReactNode;
  primary?: boolean;
  onNavigate?: (section: StudioSection) => void;
  onProfile?: () => void;
}) {
  const profile = <><span aria-hidden="true">{Array.from(account.name.trim())[0]}</span>{account.name}</>;
  return (
    <header className={styles.bar}>
      <div className={styles.inner}>
        <Link href="/workspace" className={styles.brand}>
          <span className={styles.mark}><Accessibility size={21} aria-hidden="true" /></span>
          <span><strong>禅逸瑜伽 · {account.role === "admin" ? "管理工作台" : "教练工作台"}</strong><small>会员档案与体态评估管理系统</small></span>
        </Link>
        <nav aria-label="主导航" className={styles.navigation}>
          {sections.map(({ id, label, icon: Icon }) => {
            const currentPage = id === current ? "page" : undefined;
            const content = <><Icon size={16} aria-hidden="true" />{label}</>;
            return onNavigate ? (
              <button key={id} type="button" aria-current={currentPage} onClick={() => onNavigate(id)}>{content}</button>
            ) : (
              <Link key={id} aria-current={currentPage} href={studioSectionHref(id, dossier)}>{content}</Link>
            );
          })}
        </nav>
        <div className={styles.actions}>
          {action && <div className={styles.action} data-primary={primary || undefined}>{action}</div>}
          {onProfile ? (
            <button type="button" className={styles.profile} aria-label="账户菜单" onClick={onProfile}>{profile}</button>
          ) : <span className={styles.profile}>{profile}</span>}
        </div>
      </div>
    </header>
  );
}

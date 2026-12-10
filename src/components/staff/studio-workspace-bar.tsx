import { Accessibility, Camera, Settings, UserRoundCog, UsersRound } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { StaffUser } from "@/lib/contracts";
import { useOpenProfile } from "./account";
import styles from "./studio-workspace-bar.module.css";

export type StudioSection = "overview" | "students" | "assessment" | "teachers" | "settings";

const teacherSections = [
  { id: "students", label: "学生档案", mobileLabel: "学生档案", href: "/workspace", icon: UsersRound },
  { id: "assessment", label: "体态评估", mobileLabel: "体态评估", href: "/workspace/assessment/new", icon: Camera },
] as const;

const adminSections = [
  { id: "teachers", label: "老师列表", mobileLabel: "老师列表", href: "/workspace/teachers", icon: UserRoundCog },
  { id: "students", label: "学生档案", mobileLabel: "学生档案", href: "/workspace/students", icon: UsersRound },
  { id: "settings", label: "服务配置", mobileLabel: "服务配置", href: "/workspace/settings", icon: Settings },
] as const;

export function roleSections(role: StaffUser["role"]) {
  return role === "admin" ? adminSections : teacherSections;
}

export function studioSectionHref(section: StudioSection, role: StaffUser["role"] = "teacher") {
  const match = roleSections(role).find((item) => item.id === section);
  if (match) return match.href;
  return role === "admin" ? "/workspace/teachers" : "/workspace";
}

export function StudioWorkspaceBar({ account, current, hrefs, action, primary, onNavigate, onItemClick, onProfile }: {
  account: StaffUser;
  current?: StudioSection;
  hrefs?: Partial<Record<StudioSection, string>>;
  action?: ReactNode;
  primary?: boolean;
  onNavigate?: (section: StudioSection) => void;
  onItemClick?: (section: StudioSection) => void;
  onProfile?: () => void;
}) {
  const globalProfile = useOpenProfile();
  const handleProfile = onProfile ?? globalProfile ?? undefined;
  const items = roleSections(account.role);
  const homeHref = account.role === "admin" ? "/workspace/teachers" : "/workspace";
  const profile = <><span aria-hidden="true">{Array.from(account.name.trim())[0]}</span>{account.name}</>;
  return (
    <header className={styles.bar}>
      <div className={styles.inner}>
        <Link href={homeHref} className={styles.brand}>
          <span className={styles.mark}><Accessibility size={21} aria-hidden="true" /></span>
          <span><strong>禅逸瑜伽 · {account.role === "admin" ? "管理工作台" : "教练工作台"}</strong><small>会员档案与体态评估管理系统</small></span>
        </Link>
        <nav aria-label="主导航" className={styles.navigation}>
          {items.map(({ id, label, href, icon: Icon }) => {
            const currentPage = id === current ? "page" : undefined;
            const content = <><Icon size={16} aria-hidden="true" />{label}</>;
            const targetHref = hrefs?.[id] ?? href;
            return onNavigate ? (
              <button key={id} type="button" aria-current={currentPage} onClick={() => onNavigate(id)}>{content}</button>
            ) : (
              <Link key={id} aria-current={currentPage} href={targetHref} onClick={() => onItemClick?.(id)}>{content}</Link>
            );
          })}
        </nav>
        <div className={styles.actions}>
          {action && <div className={styles.action} data-primary={primary || undefined}>{action}</div>}
          {handleProfile ? (
            <button type="button" className={styles.profile} aria-label="账户菜单" onClick={handleProfile}>{profile}</button>
          ) : <span className={styles.profile}>{profile}</span>}
        </div>
      </div>
    </header>
  );
}

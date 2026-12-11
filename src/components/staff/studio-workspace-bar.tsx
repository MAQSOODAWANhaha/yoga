import { Camera, LayoutDashboard, Settings, UserRoundCog, UsersRound } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { LotusMark } from "@/components/ui/lotus-mark";
import type { StaffUser } from "@/lib/contracts";
import { useOpenProfile } from "./account";
import styles from "./studio-workspace-bar.module.css";

export type StudioSection = "overview" | "students" | "assessment" | "teachers" | "settings";

const teacherSections = [
  { id: "students", label: "学生档案", mobileLabel: "学生档案", href: "/workspace", icon: UsersRound },
  { id: "assessment", label: "体态评估", mobileLabel: "体态评估", href: "/workspace/assessment/new", icon: Camera },
] as const;

const adminSections = [
  { id: "overview", label: "数据概览", mobileLabel: "数据概览", href: "/workspace/overview", icon: LayoutDashboard },
  { id: "teachers", label: "老师列表", mobileLabel: "老师列表", href: "/workspace/teachers", icon: UserRoundCog },
  { id: "students", label: "学生档案", mobileLabel: "学生档案", href: "/workspace/students", icon: UsersRound },
  { id: "settings", label: "服务配置", mobileLabel: "服务配置", href: "/workspace/settings", icon: Settings },
] as const;

export function roleSections(role: StaffUser["role"]) {
  return role === "admin" ? adminSections : teacherSections;
}

export function StudioWorkspaceBar({ account, current, action, primary, onItemClick, onProfile }: {
  account: StaffUser;
  current?: StudioSection;
  action?: ReactNode;
  primary?: boolean;
  onItemClick?: (section: StudioSection) => void;
  onProfile?: () => void;
}) {
  const globalProfile = useOpenProfile();
  const handleProfile = onProfile ?? globalProfile ?? undefined;
  const items = roleSections(account.role);
  const homeHref = account.role === "admin" ? "/workspace/overview" : "/workspace";
  const profile = <><span aria-hidden="true">{Array.from(account.name.trim())[0]}</span>{account.name}</>;
  return (
    <header className={styles.bar}>
      <div className={styles.inner}>
        <Link href={homeHref} className={styles.brand}>
          <span className={styles.mark}><LotusMark size={21} /></span>
          <span><strong>禅逸瑜伽 · {account.role === "admin" ? "管理工作台" : "教练工作台"}</strong><small>会员档案与体态评估管理系统</small></span>
        </Link>
        <nav aria-label="主导航" className={styles.navigation}>
          {items.map(({ id, label, href, icon: Icon }) => {
            const currentPage = id === current ? "page" : undefined;
            const content = <><Icon size={16} aria-hidden="true" />{label}</>;
            return (
              <Link key={id} aria-current={currentPage} href={href} onClick={() => onItemClick?.(id)}>{content}</Link>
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

"use client";

import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, Camera, ChartNoAxesCombined, FolderOpen, LockKeyhole, ShieldCheck, UserRound } from "lucide-react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { version } from "../../../package.json";
import { LotusMark } from "@/components/ui/lotus-mark";
import { errorMessage, request, RequestError, send } from "@/lib/request";
import { AppCheckbox, AppInput } from "@/components/staff/ui";
import styles from "./login.module.css";
import { enterDelay } from "@/lib/motion";

const loginSchema = z.object({
  identifier: z.string().trim().min(1, "请输入手机号、教练工号或工作邮箱。").max(254, "账号过长。"),
  password: z.string().min(1, "请输入密码。").max(128, "密码过长。"),
  remember_me: z.boolean(),
});

const features = [
  { icon: Camera, title: "三视角体态采集", short: "三视角采集", detail: "记录肩线、骨盆位置与下肢力线的观察，结合反馈呈现日常影响。" },
  { icon: ChartNoAxesCombined, title: "动态周期规划", short: "周期甘特图", detail: "结合评估结果与选定课程节数，自动生成四阶段训练甘特图。" },
  { icon: FolderOpen, title: "全周期档案追踪", short: "档案追踪", detail: "从建档采集、训练进行中到阶段复评，一站式跟进每位会员。" },
] as const;

export default function Login() {
  const [studioAvailable, setStudioAvailable] = useState(false);
  const [error, setError] = useState("");
  const [forgot, setForgot] = useState(false);
  const { register, control, handleSubmit, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: "", password: "", remember_me: true },
  });

  useEffect(() => {
    const controller = new AbortController();
    void request<{ label: string }>("/api/login-studio", { signal: controller.signal })
      .then(({ label }) => { if (!controller.signal.aborted && label) setStudioAvailable(true); })
      .catch(() => {});
    void request<{ user: { role?: string } }>("/api/me", { signal: controller.signal })
      .then(({ user }) => {
        if (controller.signal.aborted) return;
        const params = new URLSearchParams(window.location.search);
        const next = params.get("next");
        const fallback = user?.role === "admin" ? "/workspace/overview" : "/workspace";
        const target = next && next.startsWith("/workspace") && !next.startsWith("//") ? next : fallback;
        window.location.replace(target);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  async function submit(values: z.output<typeof loginSchema>) {
    setError("");
    try {
      await send("/api/auth/sign-in/staff", "POST", values);
      const params = new URLSearchParams(window.location.search);
      const next = params.get("next");
      let fallback = "/workspace";
      if (!next) {
        const me = await request<{ user: { role?: string } }>("/api/me").catch(() => null);
        if (me?.user?.role === "admin") fallback = "/workspace/overview";
      }
      const target = next && next.startsWith("/workspace") && !next.startsWith("//") ? next : fallback;
      window.location.replace(target);
    } catch (cause) {
      setError(cause instanceof RequestError && cause.status === 401 ? "账号或密码不正确。" : errorMessage(cause));
    }
  }

  return (
    <div className={styles.layout}>
      <header className={styles.cover}>
        <div className={styles.brand}>
          <span className={styles.mark}><LotusMark size={20} /></span>
          <div className={styles.brandName}>
            <strong className={styles.desktop}>禅逸瑜伽 · 教练工作台</strong>
            <h1 className={styles.mobile}>禅逸瑜伽 · 教练工作台</h1>
            <span className={styles.desktop}>Serene Yoga Posture Assessment</span>
            <span className={styles.mobile}>专业体态评估与会员档案管理</span>
          </div>
        </div>
        <div className={styles.description}>
          <div className={styles.value}>
            <h1>让每一次体态评估都有据可依</h1>
            <p>融合三视角站姿采集、AI 体态链路分析与分阶段周期规划，协助教练高效管理会员训练档案。</p>
          </div>
          <ul className={styles.features}>
            {features.map(({ icon: Icon, title, short, detail }, index) => (
              <li key={title} className="enter-stagger" style={enterDelay(index + 1)}>
                <span className={styles.featureIcon}><Icon size={17} aria-hidden="true" /></span>
                <div>
                  <strong className={styles.desktop}>{title}</strong>
                  <span className={styles.mobile}>{short}</span>
                  <p className={styles.desktop}>{detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className={styles.coverFooter}>
          <span>禅逸瑜伽评估中心 · 认证教练工作台</span><span>v{version}</span>
        </div>
      </header>

      <main className={styles.entry}>
        <div className={`${styles.card} enter-stagger`} style={enterDelay(1)}>
          <header className={styles.heading}>
            <span className={styles.pill}><span aria-hidden="true" />门店教练专用{studioAvailable ? " · 评估服务在线" : ""}</span>
            <div>
              <h2>欢迎回到工作台</h2>
              <p>请使用门店教练账号或绑定手机号登录</p>
            </div>
          </header>
          <form className={styles.form} noValidate onSubmit={handleSubmit(submit)}>
            <div className={styles.field}>
              <label htmlFor="login-identifier">手机号 / 教练工号</label>
              <AppInput
                {...register("identifier")}
                id="login-identifier"
                autoComplete="username"
                type="text"
                required
                maxLength={254}
                placeholder="请输入手机号或工号"
                leadingIcon={<UserRound size={17} aria-hidden="true" />}
                className="min-h-10 text-base tabular-nums"
                aria-invalid={Boolean(errors.identifier)}
                aria-describedby={errors.identifier ? "login-identifier-error" : undefined}
              />
              {errors.identifier && <p id="login-identifier-error" className={styles.error}>{errors.identifier.message}</p>}
            </div>
            <div className={styles.field}>
              <label htmlFor="login-password">登录密码</label>
              <AppInput
                {...register("password")}
                id="login-password"
                autoComplete="current-password"
                required
                maxLength={128}
                placeholder="请输入登录密码"
                leadingIcon={<LockKeyhole size={17} aria-hidden="true" />}
                passwordToggle
                className="min-h-10 text-base"
                aria-invalid={Boolean(errors.password)}
                aria-describedby={errors.password ? "login-password-error" : undefined}
              />
              {errors.password && <p id="login-password-error" className={styles.error}>{errors.password.message}</p>}
            </div>
            <div className={styles.session}>
              <Controller
                control={control}
                name="remember_me"
                render={({ field }) => (
                  <AppCheckbox
                    id="login-remember"
                    checked={Boolean(field.value)}
                    onCheckedChange={field.onChange}
                    className="items-center"
                    label={
                      <span className="text-xs font-normal text-muted">
                        <span className={styles.desktop}>7 天内保持登录</span>
                        <span className={styles.mobile}>保持登录</span>
                      </span>
                    }
                  />
                )}
              />
              <button className={styles.forgot} type="button" aria-expanded={forgot} aria-controls="login-password-help"
                onClick={() => setForgot(!forgot)}>忘记密码？</button>
            </div>
            <p className={styles.help} id="login-password-help" hidden={!forgot}>请联系所属门店店长核对账号并重置登录密码。</p>
            {error && <p className={styles.error} role="alert">{error}</p>}
            <button type="submit" className={styles.submit} disabled={isSubmitting}>
              {isSubmitting ? "正在登录…" : "登录工作台"}<ArrowRight size={17} aria-hidden="true" />
            </button>
          </form>
          <div className={styles.cardFooter}>
            <span><ShieldCheck size={16} aria-hidden="true" />认证教练专用</span>
            <span>首次开通请联系店长</span>
          </div>
        </div>
        <footer className={styles.mobileFooter}>
          <div>
            <span><ShieldCheck size={16} aria-hidden="true" />仅限禅逸瑜伽认证教练登录</span>
            <span>联系店长开通</span>
          </div>
          <p>禅逸瑜伽评估中心 · v{version}</p>
        </footer>
      </main>
    </div>
  );
}

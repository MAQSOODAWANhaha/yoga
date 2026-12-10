"use client";

import { Accessibility, ArrowRight, BookOpen, Link2Off, LockKeyhole } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import type { Comment } from "@/lib/contracts";
import type { ShareView } from "@/lib/report-contracts";
import { PublishedContent } from "./published-content";
import styles from "./report.module.css";

type Access =
  | { state: "loading" | "code" | "unavailable" | "error" }
  | { state: "ready"; view: ShareView };

function accessState(status: number): Access | null {
  if (status === 401) return { state: "code" };
  if (status === 404 || status === 410) return { state: "unavailable" };
  return null;
}

async function responseError(response: Response, fallback: string) {
  try {
    const data: unknown = await response.json();
    if (typeof data === "object" && data !== null && "error" in data && typeof data.error === "string") {
      return data.error;
    }
  } catch {
    // A gateway error may use a non-JSON response.
  }
  return fallback;
}

async function readShare(url: string, signal?: AbortSignal): Promise<Access> {
  try {
    const response = await fetch(url, { cache: "no-store", signal });
    if (response.ok) return { state: "ready", view: await response.json() as ShareView };
    return accessState(response.status) ?? { state: "error" };
  } catch {
    return { state: "error" };
  }
}

function Header() {
  return (
    <header className={styles.accessBrand}>
      <span className={styles.accessMark}><Accessibility size={18} aria-hidden="true" /></span>
      <div>
        <strong>禅逸瑜伽</strong>
        <span>会员体态评估报告专属通道</span>
      </div>
    </header>
  );
}

function AccessCard({ children }: { children: ReactNode }) {
  return (
    <main className={styles.accessBody}>
      <section className={styles.accessCard}>
        {children}
      </section>
    </main>
  );
}

function CodeForm({
  onVerify,
}: {
  onVerify: (code: string) => Promise<string | undefined>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !code.trim()) return;
    setError("");
    setPending(true);
    try {
      const failure = await onVerify(code.trim());
      if (failure) {
        setError(failure);
        input.current?.focus();
        input.current?.select();
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <AccessCard>
      <header className={styles.accessHead}>
        <span className={styles.accessTag}><LockKeyhole size={14} aria-hidden="true" />隐私报告验证</span>
        <h1>查看你的身体评估报告</h1>
        <p>请输入老师随链接发给你的访问码。</p>
      </header>
      <form onSubmit={submit} className={styles.accessForm}>
        <label htmlFor="share-code">访问码</label>
        <input
          ref={input}
          id="share-code"
          name="code"
          type="password"
          required
          autoComplete="off"
          spellCheck={false}
          maxLength={64}
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
            setError("");
          }}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "share-code-error" : undefined}
        />
        {error && <p id="share-code-error" role="alert" className={styles.accessNotice} data-tone="error">{error}</p>}
        <button
          type="submit"
          disabled={pending || !code.trim()}
          className={styles.primaryButton}
        >
          {pending ? "正在验证" : "查看身体评估报告"}
          <ArrowRight size={17} aria-hidden="true" />
        </button>
      </form>
    </AccessCard>
  );
}

export function StudentShare({ token }: { token: string }) {
  const url = `/api/share/${encodeURIComponent(token)}`;
  const [access, setAccess] = useState<Access>({ state: "loading" });

  const refresh = useCallback((signal?: AbortSignal) => {
    return readShare(url, signal).then((next) => {
      if (!signal?.aborted) setAccess(next);
    });
  }, [url]);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  const ready = access.state === "ready";
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const recheck = () => {
      if (!document.hidden) void refresh(controller.signal);
    };
    const timer = window.setInterval(recheck, 45_000);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [ready, refresh]);

  async function verify(code: string) {
    try {
      const response = await fetch(`${url}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      if (response.ok) {
        await refresh();
        return;
      }
      if (response.status === 404 || response.status === 410) {
        setAccess({ state: "unavailable" });
        return;
      }
      if (response.status === 429) return "尝试次数较多，请稍后再试。";
      return await responseError(response, "验证失败，请核对访问码后重试。");
    } catch {
      return "暂时无法连接，请稍后再试。";
    }
  }

  async function postComment(targetType: Comment["targetType"], targetId: string, body: string) {
    try {
      const response = await fetch(`${url}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetType, targetId, body }),
      });
      if (response.ok) {
        await refresh();
        return;
      }
      if (response.status === 401 || response.status === 410) {
        setAccess(accessState(response.status) ?? { state: "error" });
      }
      return await responseError(response, "留言暂时未发送，请重试。");
    } catch {
      return "暂时无法连接，留言仍保留在输入框中。";
    }
  }

  if (access.state === "ready") {
    return <div className={styles.shell}><PublishedContent view={access.view} onComment={postComment} /></div>;
  }

  return (
    <div className={styles.shell}>
      <Header />
      {access.state === "code" ? (
        <CodeForm onVerify={verify} />
      ) : (
        <AccessCard>
          <header className={styles.accessHead}>
            <span className={styles.accessTag} data-tone={access.state === "unavailable" ? "warning" : access.state === "error" ? "error" : undefined}>
              {access.state === "unavailable" ? <Link2Off size={14} aria-hidden="true" /> : <BookOpen size={14} aria-hidden="true" />}
              {access.state === "unavailable" ? "已停止访问" : access.state === "error" ? "连接异常" : "专属报告"}
            </span>
            <h1>
              {access.state === "loading" ? "正在打开训练档案" : access.state === "unavailable" ? "分享链接已失效" : "暂时无法打开档案"}
            </h1>
            {access.state === "unavailable" && <p className={styles.accessNotice} data-tone="warning">该分享链接已到期或被老师撤销，请联系老师获取有效的分享链接。</p>}
            {access.state === "error" && <p className={styles.accessNotice} data-tone="error">网络或服务暂时不可用，请稍后重试。</p>}
            {access.state === "loading" && <p role="status">正在检查访问状态…</p>}
          </header>
          {access.state === "error" && (
            <div className={styles.accessActions}>
              <button
                type="button"
                onClick={() => { setAccess({ state: "loading" }); void refresh(); }}
                className={styles.primaryButton}
              >重试</button>
            </div>
          )}
        </AccessCard>
      )}
    </div>
  );
}

"use client";

import { Copy, ExternalLink, Link2, RotateCcw } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { Share } from "@/lib/contracts";
import { errorMessage, send } from "./request";
import { Button, Feedback, Field, Input, Panel, Status, buttonClass } from "./ui";

function dateInput(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function SharePanel({
  studentId,
  share,
  editable,
  reload,
}: {
  studentId: string;
  share: Share | null;
  editable: boolean;
  reload: () => Promise<unknown>;
}) {
  const [code, setCode] = useState("");
  const [expiry, setExpiry] = useState(dateInput(share?.expiresAt));
  const [limited, setLimited] = useState(Boolean(share?.expiresAt));
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [issuedCode, setIssuedCode] = useState("");
  const [clock, setClock] = useState(() => Date.now());
  const active = share && !share.revokedAt && (!share.expiresAt || new Date(share.expiresAt).getTime() > clock);
  const path = share ? "/s/" + share.token : "";
  const endpoint = "/api/students/" + studentId + "/share";

  useEffect(() => {
    if (!share?.expiresAt || share.revokedAt) return;
    const timer = setInterval(() => setClock(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [share?.expiresAt, share?.revokedAt]);

  function fillCode() {
    setCode(String(10000000 + crypto.getRandomValues(new Uint32Array(1))[0] % 90000000));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await send(endpoint, "POST", { code, expiresAt: limited ? new Date(expiry).toISOString() : null });
      await reload();
      setIssuedCode(code);
      setCode("");
      setNotice("学生分享已保存。");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await send(endpoint, "DELETE");
      await reload();
      setCode("");
      setIssuedCode("");
      setConfirm(false);
      setNotice("学生分享已撤销。");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string, success: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(success);
    } catch {
      setNotice(value);
    }
  }

  return (
    <Panel title="学生分享" action={<Status tone={active ? "green" : "neutral"}>{active ? "已开通" : "未开通"}</Status>}>
      <div className="grid min-w-0 gap-4 p-4 md:p-6">
        <p className="max-w-[70ch] text-sm leading-6 text-[#52645b]">学生凭专属链接与访问码查看已发布的评估和方案，并可以留言。</p>
        <div className={"grid min-w-0 items-start gap-4 " + (active && editable ? "md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" : "max-w-2xl")}>
          {active && (
            <div className="grid min-w-0 gap-3 rounded-[10px] border border-[#d8ded4] bg-[#edf1e8] p-3.5 md:p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-[#193f35]"><Link2 size={17} aria-hidden="true" />学生专属链接</h3>
              <dl className="grid gap-0.5 text-sm sm:flex sm:flex-wrap sm:gap-2">
                <dt className="text-[#52645b]">有效期</dt>
                <dd className="tabular-nums text-[#193f35]">{share.expiresAt ? new Date(share.expiresAt).toLocaleString("zh-CN") : "长期有效"}</dd>
              </dl>
              <div className="flex flex-wrap gap-2">
                {editable && <Button kind="secondary" onClick={() => copy(new URL(path, window.location.origin).href, "已复制学生链接。")}><Copy size={15} aria-hidden="true" /> 复制学生链接</Button>}
                <a href={path} target="_blank" rel="noreferrer" className={buttonClass("plain")}>打开学生页面 <ExternalLink size={15} aria-hidden="true" /></a>
              </div>
              {editable && issuedCode && (
                <div className="flex flex-wrap items-center gap-2 border-t border-[#d8ded4] pt-2 text-sm">
                  <span>本次访问码 <strong className="tabular-nums">{issuedCode}</strong></span>
                  <Button kind="plain" onClick={() => copy(issuedCode, "已复制访问码。")}>复制访问码</Button>
                </div>
              )}
            </div>
          )}
          {editable && (
            <form onSubmit={save} className="grid min-w-0 gap-3.5 rounded-[10px] border border-[#d8ded4] bg-[#fbfaf4] p-3.5 md:p-4">
              <div className="grid min-w-0 gap-2">
                <Field label={active ? "设置新的访问码" : "访问码"} hint="使用 6–12 位数字。保存新访问码后，学生需重新验证。">
                  <Input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    required
                    pattern="[0-9]{6,12}"
                    maxLength={12}
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                  />
                </Field>
                <div><Button kind="secondary" onClick={fillCode}><RotateCcw size={15} aria-hidden="true" /> 生成访问码</Button></div>
              </div>
              <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
                <input className="size-4 shrink-0 accent-[#193f35]" type="checkbox" checked={limited} onChange={(event) => setLimited(event.target.checked)} />
                指定到期时间
              </label>
              {limited && <Field label="到期时间"><Input type="datetime-local" required value={expiry} onChange={(event) => setExpiry(event.target.value)} /></Field>}
              <div className="flex flex-wrap gap-2 border-t border-[#d8ded4] pt-3">
                <Button type="submit" disabled={busy}>{busy ? "正在保存…" : active ? "更新学生分享" : "开通学生分享"}</Button>
                {active && !confirm && <Button kind="plain" disabled={busy} onClick={() => setConfirm(true)}>撤销分享</Button>}
              </div>
            </form>
          )}
        </div>
        {confirm && <div className="grid gap-2 rounded-md border border-[#e7cfc2] bg-[#f7ece4] p-3">
          <p className="text-sm leading-6 text-[#874832]">撤销后，学生已有的访问会话将失效。</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={revoke}>确认撤销</Button>
            <Button kind="plain" disabled={busy} onClick={() => setConfirm(false)}>取消</Button>
          </div>
        </div>}
        <Feedback message={error} />
        <Feedback message={notice} tone="success" />
      </div>
    </Panel>
  );
}

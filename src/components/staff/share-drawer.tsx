"use client";

import { Calendar, Copy, ExternalLink, Link2, RotateCcw, Share2, ShieldAlert } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { Share } from "@/lib/contracts";
import { errorMessage, send } from "@/lib/request";
import { AppDatePicker, AppDrawer, AppInput } from "./ui";

type DrawerBodyProps = {
  studentId: string;
  share: Share | null;
  editable: boolean;
  reload: () => Promise<unknown>;
};

export function ShareDrawer({
  open,
  onClose,
  studentId,
  studentName,
  share,
  editable,
  reload,
}: {
  open: boolean;
  onClose: () => void;
  studentId: string;
  studentName: string;
  share: Share | null;
  editable: boolean;
  reload: () => Promise<unknown>;
}) {
  return (
    <AppDrawer
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title="分享报告给会员"
      subtitle={`管理会员专属链接、访问码与有效期 · ${studentName}`}
      icon={<Share2 size={18} aria-hidden="true" />}
      closeLabel="关闭分享设置"
      maxWidthClass="sm:max-w-[34rem]"
    >
      {open && (
        <ShareDrawerBody
          key={studentId}
          studentId={studentId}
          share={share}
          editable={editable}
          reload={reload}
        />
      )}
    </AppDrawer>
  );
}

function ExpiryControls({
  limited,
  expiry,
  onLimitedChange,
  onExpiryChange,
  disabled,
}: {
  limited: boolean;
  expiry: string;
  onLimitedChange: (limited: boolean) => void;
  onExpiryChange: (expiry: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-1.5">
      <span className="text-xs font-medium text-muted">链接有效期</span>
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={!limited}
          onClick={() => { onLimitedChange(false); onExpiryChange(""); }}
          className={"rounded-full border px-3 py-1 text-xs font-medium " + (!limited ? "border-transparent bg-primary-soft text-primary" : "border-[var(--field-border)] bg-white text-muted")}
        >
          长期有效
        </button>
        {[7, 30].map((days) => (
          <button
            key={days}
            type="button"
            disabled={disabled}
            onClick={() => {
              onLimitedChange(true);
              onExpiryChange(dateInput(new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()));
            }}
            className="rounded-full border border-[var(--field-border)] bg-white px-3 py-1 text-xs font-medium text-muted hover:bg-surface-muted"
          >
            {days} 天有效
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          aria-pressed={limited}
          onClick={() => onLimitedChange(true)}
          className={"rounded-full border px-3 py-1 text-xs font-medium " + (limited ? "border-transparent bg-primary-soft text-primary" : "border-[var(--field-border)] bg-white text-muted")}
        >
          指定到期
        </button>
      </div>
      {limited && (
        <div className="mt-1">
          <AppDatePicker
            ariaLabel="指定到期时间"
            mode="datetime"
            disabled={disabled}
            clearable={false}
            value={expiry}
            placeholder="选择到期日期与时间"
            onChange={onExpiryChange}
          />
        </div>
      )}
    </div>
  );
}

function dateInput(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function ShareDrawerBody({
  studentId,
  share,
  editable,
  reload,
}: DrawerBodyProps) {
  const [clock, setClock] = useState(() => Date.now());
  const [code, setCode] = useState("");
  const [issuedCode, setIssuedCode] = useState("");
  const [resettingCode, setResettingCode] = useState(() => !(share && !share.revoked_at && (!share.expires_at || new Date(share.expires_at).getTime() > Date.now())));
  const [editingExpiry, setEditingExpiry] = useState(false);
  const [expiry, setExpiry] = useState(() => dateInput(share?.expires_at));
  const [limited, setLimited] = useState(() => Boolean(share?.expires_at));
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState("");
  const [shareNotice, setShareNotice] = useState("");

  useEffect(() => {
    if (!share?.expires_at || share.revoked_at) return;
    const timer = setInterval(() => setClock(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [share?.expires_at, share?.revoked_at]);

  const active = Boolean(share && !share.revoked_at && (!share.expires_at || new Date(share.expires_at).getTime() > clock));
  const path = share ? `/s/${share.token}` : "";
  const fullUrl = typeof window !== "undefined" && path ? new URL(path, window.location.origin).href : path;
  const endpoint = `/api/students/${studentId}/share`;

  function fillCode() {
    const generated = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    setCode(generated);
  }

  async function copy(value: string, successText: string) {
    try {
      await navigator.clipboard.writeText(value);
      setShareNotice(successText);
    } catch {
      setShareNotice(value);
    }
  }

  async function saveShareConfig(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || shareBusy) return;
    if (limited && !expiry) {
      setShareError("请选择链接到期时间。");
      return;
    }
    setShareBusy(true);
    setShareError("");
    setShareNotice("");
    try {
      await send(endpoint, "POST", { code, expires_at: limited && expiry ? new Date(expiry).toISOString() : null });
      await reload();
      setIssuedCode(code);
      setCode("");
      setResettingCode(false);
      setEditingExpiry(false);
      setShareNotice("专属分享链接与访问码已生效。");
    } catch (cause) {
      setShareError(errorMessage(cause));
    } finally {
      setShareBusy(false);
    }
  }

  async function saveExpiryOnly(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || shareBusy) return;
    if (limited && !expiry) {
      setShareError("请选择链接到期时间。");
      return;
    }
    setShareBusy(true);
    setShareError("");
    setShareNotice("");
    try {
      await send(endpoint, "PATCH", { expires_at: limited && expiry ? new Date(expiry).toISOString() : null });
      await reload();
      setEditingExpiry(false);
      setShareNotice("分享有效期已更新（原访问码与当前已验证会话继续有效）。");
    } catch (cause) {
      setShareError(errorMessage(cause));
    } finally {
      setShareBusy(false);
    }
  }

  async function revokeShareConfig() {
    if (!editable || shareBusy) return;
    setShareBusy(true);
    setShareError("");
    setShareNotice("");
    try {
      await send(endpoint, "DELETE");
      await reload();
      setIssuedCode("");
      setCode("");
      setConfirmRevoke(false);
      setEditingExpiry(false);
      setResettingCode(true);
      setShareNotice("分享链接已撤销，现有访问会话已失效。");
    } catch (cause) {
      setShareError(errorMessage(cause));
    } finally {
      setShareBusy(false);
    }
  }

  return (
    <>
      <section className="grid gap-4 rounded-[var(--radius-md)] bg-white p-4 shadow-[var(--shadow-card)] sm:p-5" aria-labelledby="share-section-link">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="share-section-link" className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Link2 size={16} className="text-primary" aria-hidden="true" />
            专属分享链接与访问控制
          </h3>
          <span className={"inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium " + (active ? "bg-success-soft text-on-success-soft" : "bg-surface-muted text-muted")}>
            <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
            {active ? "已生效" : "未开通"}
          </span>
        </div>

        {active && (
          <div className="grid gap-3 rounded-[var(--radius-sm)] bg-surface-muted/75 p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <AppInput
                type="text"
                readOnly
                aria-label="专属分享链接"
                value={fullUrl}
                className="min-h-8 basis-full text-xs tabular-nums sm:basis-0 sm:flex-1"
              />
              <button
                type="button"
                onClick={() => void copy(fullUrl, "已复制专属分享链接。")}
                className="inline-flex min-h-8 flex-1 items-center justify-center gap-1 rounded-full bg-primary px-3 text-xs font-medium text-white hover:bg-primary-hover sm:flex-none"
              >
                <Copy size={13} aria-hidden="true" />复制链接
              </button>
              <a
                href={path}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-8 items-center gap-1 rounded-full border border-[var(--field-border)] bg-white px-3 text-xs font-medium text-ink hover:bg-surface-muted"
              >
                打开<ExternalLink size={12} aria-hidden="true" />
              </a>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--divider)] pt-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-muted">
                <span>访问码</span>
                {issuedCode ? (
                  <strong className="font-mono text-sm font-semibold text-ink tabular-nums">{issuedCode}</strong>
                ) : (
                  <span className="font-medium text-ink">已加密配置</span>
                )}
                <span>· 有效期：{share?.expires_at ? new Date(share.expires_at).toLocaleString("zh-CN") : "长期有效"}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {editable && !resettingCode && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingExpiry((v) => !v);
                      setExpiry(dateInput(share?.expires_at));
                      setLimited(Boolean(share?.expires_at));
                      setShareError("");
                      setShareNotice("");
                    }}
                    className="inline-flex min-h-7 items-center gap-1 rounded-full border border-[var(--field-border)] bg-white px-2.5 text-xs font-medium text-ink hover:bg-surface-muted"
                  >
                    <Calendar size={12} aria-hidden="true" />修改有效期
                  </button>
                )}
                {editable && !resettingCode && (
                  <button
                    type="button"
                    onClick={() => { setEditingExpiry(false); setResettingCode(true); fillCode(); }}
                    className="inline-flex min-h-7 items-center gap-1 rounded-full border border-[var(--field-border)] bg-white px-2.5 text-xs font-medium text-primary hover:bg-primary-soft"
                  >
                    <RotateCcw size={12} aria-hidden="true" />重置
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {editable && active && !resettingCode && editingExpiry && (
          <form onSubmit={saveExpiryOnly} className="grid gap-3 rounded-[var(--radius-sm)] border border-[var(--divider)] bg-surface-muted/40 p-3.5">
            <ExpiryControls
              limited={limited}
              expiry={expiry}
              onLimitedChange={setLimited}
              onExpiryChange={setExpiry}
              disabled={shareBusy}
            />
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={shareBusy}
                onClick={() => setEditingExpiry(false)}
                className="rounded-full px-3 py-1.5 text-xs font-medium text-muted hover:bg-surface-muted"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={shareBusy}
                className="inline-flex min-h-9 items-center gap-1 rounded-full bg-primary px-4 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-55"
              >
                {shareBusy ? "正在保存…" : "保存有效期"}
              </button>
            </div>
          </form>
        )}

        {editable && resettingCode && (
          <form onSubmit={saveShareConfig} className="grid gap-3 rounded-[var(--radius-sm)] border border-[var(--divider)] bg-surface-muted/40 p-3.5">
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="drawer-share-code" className="text-xs font-medium text-ink">
                  {active ? "重置访问码（6–12 位数字）" : "设置访问码（6–12 位数字）"}
                </label>
                <button type="button" onClick={fillCode} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                  <RotateCcw size={12} aria-hidden="true" />随机生成
                </button>
              </div>
              <AppInput
                id="drawer-share-code"
                passwordToggle
                inputMode="numeric"
                autoComplete="off"
                required
                pattern="[0-9]{6,12}"
                maxLength={12}
                placeholder="例如 684210"
                value={code}
                className="text-sm font-semibold tabular-nums"
                onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
              />
            </div>

            <ExpiryControls
              limited={limited}
              expiry={expiry}
              onLimitedChange={setLimited}
              onExpiryChange={setExpiry}
              disabled={shareBusy}
            />

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {active && (
                <button
                  type="button"
                  disabled={shareBusy}
                  onClick={() => { setResettingCode(false); setCode(""); }}
                  className="rounded-full px-3 py-1.5 text-xs font-medium text-muted hover:bg-surface-muted"
                >
                  取消重置
                </button>
              )}
              <button
                type="submit"
                disabled={shareBusy}
                className="inline-flex min-h-9 items-center gap-1 rounded-full bg-primary px-4 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-55"
              >
                {shareBusy ? "正在保存…" : active ? "保存新访问码" : "开通分享链接"}
              </button>
            </div>
          </form>
        )}

        {editable && active && !confirmRevoke && (
          <div className="flex justify-end">
            <button
              type="button"
              disabled={shareBusy}
              onClick={() => setConfirmRevoke(true)}
              className="inline-flex items-center gap-1 text-xs font-medium text-error hover:underline"
            >
              <ShieldAlert size={13} aria-hidden="true" />撤销此分享链接
            </button>
          </div>
        )}

        {confirmRevoke && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] bg-warning-soft/70 p-3 text-xs text-on-warning-soft">
            <span>撤销后，会员已验证的设备会话将立即失效。</span>
            <div className="flex items-center gap-2">
              <button type="button" disabled={shareBusy} onClick={() => setConfirmRevoke(false)} className="rounded-full bg-white px-3 py-1 font-medium text-ink">
                取消
              </button>
              <button type="button" disabled={shareBusy} onClick={() => void revokeShareConfig()} className="rounded-full bg-error px-3 py-1 font-medium text-white">
                确认撤销
              </button>
            </div>
          </div>
        )}

        {shareError && <p role="alert" className="text-xs font-medium text-error">{shareError}</p>}
        {shareNotice && <p role="status" className="text-xs font-medium text-on-success-soft">{shareNotice}</p>}
      </section>

      <p className="rounded-[var(--radius-sm)] bg-surface-muted/70 px-3.5 py-2.5 text-xs leading-5 text-muted">
        说明：在报告中确认发布训练方案后，对应的完整体态评估报告与三视角照片将自动向持有有效链接的会员开放（「待老师复核提醒」仅工作台可见）。
      </p>
    </>
  );
}

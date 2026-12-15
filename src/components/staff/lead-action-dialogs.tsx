"use client";

import { useState, type FormEvent } from "react";
import { quickFollowUpValue, toIsoOffset, type TeacherOption } from "@/components/staff/lead-create-dialog";
import { AppDatePicker, AppDialog, AppInput, AppSelect, AppTextarea, Feedback } from "@/components/staff/ui";
import {
  leadIntentLabels,
  leadIntents,
  leadLostReasonLabels,
  leadLostReasons,
  leadSourceLabels,
  leadSources,
  type LeadIntent,
  type LeadLostReason,
  type LeadSource,
} from "@/lib/leads";
import { errorMessage, send } from "@/lib/request";

export function ConvertMemberDialog({
  open,
  onOpenChange,
  leadId,
  name,
  onConverted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leadId: string;
  name: string;
  onConverted: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function confirmConvert() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await send(`/api/leads/${leadId}/convert`, "POST", {});
      window.dispatchEvent(new CustomEvent("yoga:leads-changed"));
      onOpenChange(false);
      await onConverted();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppDialog
      open={open}
      onOpenChange={(next) => { if (!busy) { setError(""); onOpenChange(next); } }}
      title={`确认成交 · ${name}`}
      description="转正后该客户将移入「学生档案」，不再出现在潜客待跟进提醒中。"
      maxWidthClass="max-w-[30rem]"
    >
      <div className="grid gap-4 text-sm text-muted">
        <p className="rounded-[var(--radius-sm)] bg-primary-soft/60 px-3.5 py-2.5 text-xs leading-5 text-primary">
          原有体态评估报告、三视图照片、方案草案或已发布方案、专属分享链接与留言将完整保留并带入「学生档案」。
        </p>
        <Feedback message={error} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" disabled={busy} onClick={() => onOpenChange(false)} className="ui-button ui-button--secondary">
            取消
          </button>
          <button type="button" disabled={busy} onClick={() => void confirmConvert()} className="ui-button ui-button--primary">
            {busy ? "正在转正…" : "确认转为正式会员"}
          </button>
        </div>
      </div>
    </AppDialog>
  );
}

export function MarkLostDialog({
  open,
  onOpenChange,
  leadId,
  name,
  onMarked,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leadId: string;
  name: string;
  onMarked: () => Promise<void> | void;
}) {
  const [reason, setReason] = useState<LeadLostReason | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!reason) {
      setError("请选择流失原因。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await send(`/api/leads/${leadId}`, "PATCH", {
        status: "lost",
        lost_reason: reason,
        lost_note: note.trim() || null,
      });
      window.dispatchEvent(new CustomEvent("yoga:leads-changed"));
      setReason("");
      setNote("");
      onOpenChange(false);
      await onMarked();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppDialog
      open={open}
      onOpenChange={(next) => { if (!busy) { setError(""); onOpenChange(next); } }}
      title={`标记已流失 · ${name}`}
      description="标记后将退出待跟进提醒；若日后客户回访，可随时一键重新激活。"
      maxWidthClass="max-w-[30rem]"
    >
      <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
        <div className="grid gap-1.5 text-xs font-medium text-ink">
          <span>流失原因 *</span>
          <AppSelect
            ariaLabel="流失原因"
            value={reason}
            placeholder="请选择流失原因"
            onValueChange={(value) => setReason(value as LeadLostReason)}
            options={leadLostReasons.map((key) => ({ value: key, label: leadLostReasonLabels[key] }))}
          />
        </div>
        <label className="grid gap-1 text-xs font-medium text-ink">
          <span>补充说明（选填）</span>
          <AppTextarea
            rows={2}
            maxLength={500}
            value={note}
            placeholder="例如：预算暂时只接受小班课"
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <Feedback message={error} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" disabled={busy} onClick={() => onOpenChange(false)} className="ui-button ui-button--secondary">
            取消
          </button>
          <button type="submit" disabled={busy} className="ui-button ui-button--primary">
            {busy ? "正在保存…" : "确认标记流失"}
          </button>
        </div>
      </form>
    </AppDialog>
  );
}

export function ReassignLeadDialog({
  open,
  onOpenChange,
  leadId,
  name,
  currentTeacherId,
  teachers,
  onReassigned,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leadId: string;
  name: string;
  currentTeacherId: string;
  teachers: TeacherOption[];
  onReassigned: () => Promise<void> | void;
}) {
  const candidates = teachers.filter((teacher) => !teacher.banned && teacher.id !== currentTeacherId);
  const [targetId, setTargetId] = useState(candidates[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const effectiveTargetId = candidates.some((item) => item.id === targetId) ? targetId : (candidates[0]?.id ?? "");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!effectiveTargetId) {
      setError("暂无其他可接手的启用中老师。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await send(`/api/leads/${leadId}/reassign`, "POST", { target_teacher_id: effectiveTargetId });
      window.dispatchEvent(new CustomEvent("yoga:leads-changed"));
      onOpenChange(false);
      await onReassigned();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppDialog
      open={open}
      onOpenChange={(next) => { if (!busy) { setError(""); onOpenChange(next); } }}
      title={`移交线索 · ${name}`}
      description="移交后原老师不再可见该潜客，系统将在时间轴自动留存移交记录。"
      maxWidthClass="max-w-[30rem]"
    >
      <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
        <div className="grid gap-1.5 text-xs font-medium text-ink">
          <span>移交给哪位老师 *</span>
          <AppSelect
            ariaLabel="目标老师"
            value={effectiveTargetId}
            placeholder="请选择启用中的老师"
            onValueChange={setTargetId}
            options={candidates.map((teacher) => ({ value: teacher.id, label: teacher.name }))}
          />
        </div>
        <Feedback message={error} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" disabled={busy} onClick={() => onOpenChange(false)} className="ui-button ui-button--secondary">
            取消
          </button>
          <button type="submit" disabled={busy || !candidates.length} className="ui-button ui-button--primary">
            {busy ? "正在移交…" : "确认移交"}
          </button>
        </div>
      </form>
    </AppDialog>
  );
}

export function ToLeadDialog({
  open,
  onOpenChange,
  studentId,
  name,
  onConverted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  studentId: string;
  name: string;
  onConverted: () => Promise<void> | void;
}) {
  const [source, setSource] = useState<LeadSource | "">("");
  const [intentLevel, setIntentLevel] = useState<LeadIntent>("medium");
  const [wechatId, setWechatId] = useState("");
  const [nextFollowUp, setNextFollowUp] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await send(`/api/students/${studentId}/to-lead`, "POST", {
        source: source || null,
        intent_level: intentLevel,
        ...(wechatId.trim() ? { wechat_id: wechatId.trim() } : {}),
        next_follow_up_at: toIsoOffset(nextFollowUp),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      window.dispatchEvent(new CustomEvent("yoga:leads-changed"));
      onOpenChange(false);
      await onConverted();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppDialog
      open={open}
      onOpenChange={(next) => { if (!busy) { setError(""); onOpenChange(next); } }}
      title={`转入客户跟踪 · ${name}`}
      description="若客人离店考虑、尚未成交，可将其转为潜在客户继续跟进；原有评估与照片完整保留。"
      maxWidthClass="max-w-[32rem]"
    >
      <form className="grid gap-3.5" onSubmit={(event) => void submit(event)}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1 text-xs font-medium text-ink">
            <span>线索来源（选填）</span>
            <AppSelect
              ariaLabel="转入线索来源"
              value={source}
              onValueChange={(value) => setSource(value as LeadSource | "")}
              options={[
                { value: "", label: "暂不选择" },
                ...leadSources.map((key) => ({ value: key, label: leadSourceLabels[key] })),
              ]}
            />
          </div>
          <label className="grid gap-1 text-xs font-medium text-ink">
            <span>微信号（选填）</span>
            <AppInput maxLength={64} value={wechatId} placeholder="选填" onChange={(e) => setWechatId(e.target.value)} />
          </label>
        </div>
        <div className="grid gap-1.5 text-xs font-medium text-ink">
          <span>意向度</span>
          <div className="flex flex-wrap gap-2">
            {leadIntents.map((intent) => (
              <button
                key={intent}
                type="button"
                aria-pressed={intentLevel === intent}
                onClick={() => setIntentLevel(intent)}
                className={
                  "min-h-8 rounded-full px-3 py-1 text-xs font-medium transition-colors " +
                  (intentLevel === intent
                    ? "bg-primary text-white"
                    : "bg-surface-muted text-muted hover:bg-primary-soft hover:text-primary")
                }
              >
                {leadIntentLabels[intent]}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-1.5 text-xs font-medium text-ink">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>下次跟进时间（选填）</span>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: "明天", days: 1 },
                { label: "3 天后", days: 3 },
                { label: "1 周后", days: 7 },
              ].map(({ label, days }) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setNextFollowUp(quickFollowUpValue(days))}
                  className="min-h-8 rounded-full bg-surface-muted px-3 py-1 text-[11px] font-medium text-muted hover:bg-primary-soft hover:text-primary"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <AppDatePicker
            ariaLabel="下次跟进时间"
            mode="datetime"
            value={nextFollowUp}
            placeholder="选填，点击选择日期与时间"
            onChange={setNextFollowUp}
          />
        </div>
        <label className="grid gap-1 text-xs font-medium text-ink">
          <span>到店沟通纪要（选填）</span>
          <AppTextarea
            rows={2}
            maxLength={1000}
            value={note}
            placeholder="例如：客人比较满意肩颈评估结论，想回家和家人商量下周报课"
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <Feedback message={error} />
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button type="button" disabled={busy} onClick={() => onOpenChange(false)} className="ui-button ui-button--secondary">
            取消
          </button>
          <button type="submit" disabled={busy} className="ui-button ui-button--primary">
            {busy ? "正在转入…" : "确认转入客户跟踪"}
          </button>
        </div>
      </form>
    </AppDialog>
  );
}

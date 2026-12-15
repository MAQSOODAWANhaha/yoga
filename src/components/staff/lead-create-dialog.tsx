"use client";

import { useState, type FormEvent } from "react";
import { Goals } from "@/components/staff/goals";
import { AppDatePicker, AppDialog, AppInput, AppSelect, AppTextarea, Feedback } from "@/components/staff/ui";
import {
  leadIntentLabels,
  leadIntents,
  leadSourceLabels,
  leadSources,
  type LeadIntent,
  type LeadSource,
} from "@/lib/leads";
import { errorMessage, send } from "@/lib/request";

export type TeacherOption = { id: string; name: string; banned?: boolean };

export function quickFollowUpValue(days: number) {
  const target = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T18:00`;
}

export function toIsoOffset(localDatetime: string) {
  if (!localDatetime.trim()) return null;
  const parsed = new Date(localDatetime);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function LeadCreateDialog({
  open,
  onOpenChange,
  isAdmin,
  teachers,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isAdmin: boolean;
  teachers: TeacherOption[];
  onCreated: (leadId: string) => void;
}) {
  const activeTeachers = teachers.filter((teacher) => !teacher.banned);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [wechatId, setWechatId] = useState("");
  const [source, setSource] = useState<LeadSource | "">("");
  const [sourceDetail, setSourceDetail] = useState("");
  const [intentLevel, setIntentLevel] = useState<LeadIntent>("medium");
  const [goals, setGoals] = useState<string[]>([]);
  const [nextFollowUp, setNextFollowUp] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const effectiveOwnerId = activeTeachers.some((teacher) => teacher.id === ownerId)
    ? ownerId
    : (activeTeachers[0]?.id ?? "");

  function resetForm() {
    setName("");
    setPhone("");
    setWechatId("");
    setSource("");
    setSourceDetail("");
    setIntentLevel("medium");
    setGoals([]);
    setNextFollowUp("");
    setOwnerId(activeTeachers[0]?.id ?? "");
    setNote("");
    setError("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) {
      setError("请填写潜客姓名或称呼。");
      return;
    }
    if (!phone.trim() && !wechatId.trim()) {
      setError("请至少填写手机号或微信号中的一项。");
      return;
    }
    if (isAdmin && !effectiveOwnerId) {
      setError("请选择负责跟进的老师。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { lead } = await send<{ lead: { id: string } }>("/api/leads", "POST", {
        name: name.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(wechatId.trim() ? { wechat_id: wechatId.trim() } : {}),
        source: source || null,
        source_detail: sourceDetail.trim() || null,
        intent_level: intentLevel,
        interest_goals: goals,
        next_follow_up_at: toIsoOffset(nextFollowUp),
        ...(isAdmin ? { owner_id: effectiveOwnerId } : {}),
        ...(!isAdmin && note.trim() ? { note: note.trim() } : {}),
      });
      window.dispatchEvent(new CustomEvent("yoga:leads-changed"));
      resetForm();
      onOpenChange(false);
      onCreated(lead.id);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const sourceOptions = [
    { value: "", label: "暂不选择（可后续补录）" },
    ...leadSources.map((key) => ({ value: key, label: leadSourceLabels[key] })),
  ];

  return (
    <AppDialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          if (!next) setError("");
          onOpenChange(next);
        }
      }}
      title={isAdmin ? "新建线索并指派老师" : "新建潜客线索"}
      description="记录基础联系方式与意向度；到店后可直接从线索发起体态评估。"
      maxWidthClass="max-w-[36rem]"
    >
      <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-xs font-medium text-ink sm:col-span-2">
            <span>客户姓名 / 称呼 *</span>
            <AppInput
              required
              maxLength={100}
              value={name}
              placeholder="例如：林女士"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-ink">
            <span>联系电话（手机 / 微信至少填一项）</span>
            <AppInput
              type="tel"
              maxLength={32}
              value={phone}
              placeholder="例如：13800138000"
              onChange={(event) => setPhone(event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-ink">
            <span>微信号</span>
            <AppInput
              maxLength={64}
              value={wechatId}
              placeholder="例如：yoga_lin"
              onChange={(event) => setWechatId(event.target.value)}
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1 text-xs font-medium text-ink">
            <span>线索来源</span>
            <AppSelect
              ariaLabel="线索来源"
              value={source}
              onValueChange={(value) => setSource(value as LeadSource | "")}
              options={sourceOptions}
            />
          </div>
          <label className="grid gap-1 text-xs font-medium text-ink">
            <span>来源备注（选填）</span>
            <AppInput
              maxLength={120}
              value={sourceDetail}
              placeholder="例如：老会员张敏推荐"
              onChange={(event) => setSourceDetail(event.target.value)}
            />
          </label>
        </div>

        {isAdmin && (
          <div className="grid gap-1 text-xs font-medium text-ink">
            <span>指派负责老师 *</span>
            <AppSelect
              ariaLabel="指派负责老师"
              value={effectiveOwnerId}
              onValueChange={setOwnerId}
              options={activeTeachers.map((teacher) => ({ value: teacher.id, label: teacher.name }))}
              placeholder="请选择启用中的老师"
            />
          </div>
        )}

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
                  "min-h-9 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors " +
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

        <div className="grid gap-1.5">
          <Goals value={goals} onChange={setGoals} />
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

        {!isAdmin && (
          <label className="grid gap-1 text-xs font-medium text-ink">
            <span>首次沟通备注（选填）</span>
            <AppTextarea
              rows={2}
              maxLength={1000}
              value={note}
              placeholder="例如：咨询肩颈缓解与普拉提私教，约本周六下午到店体验"
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        )}

        <Feedback message={error} />

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => onOpenChange(false)}
            className="ui-button ui-button--secondary"
          >
            取消
          </button>
          <button type="submit" disabled={busy} className="ui-button ui-button--primary">
            {busy ? "正在保存…" : isAdmin ? "保存并指派" : "保存线索"}
          </button>
        </div>
      </form>
    </AppDialog>
  );
}

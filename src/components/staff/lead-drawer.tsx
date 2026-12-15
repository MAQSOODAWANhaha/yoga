"use client";

import {
  ArrowRight,
  BadgeCheck,
  CalendarClock,
  Camera,
  CheckCircle2,
  ClipboardList,
  MessageSquarePlus,
  Pencil,
  RotateCcw,
  UserCheck,
  UserX,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Goals } from "@/components/staff/goals";
import { ConvertMemberDialog, MarkLostDialog, ReassignLeadDialog } from "@/components/staff/lead-action-dialogs";
import { quickFollowUpValue, toIsoOffset, type TeacherOption } from "@/components/staff/lead-create-dialog";
import { AppDatePicker, AppDrawer, AppInput, AppSelect, AppTextarea, Feedback } from "@/components/staff/ui";
import {
  leadFollowUpChannelLabels,
  leadIntentLabels,
  leadIntents,
  leadLostReasonLabels,
  leadReminderLabels,
  leadSourceLabels,
  leadSources,
  leadStatusLabels,
  teacherFollowUpChannels,
  type LeadDetailResponse,
  type LeadIntent,
  type LeadSource,
  type LeadStatus,
  type TeacherFollowUpChannel,
} from "@/lib/leads";
import { errorMessage, request, send } from "@/lib/request";

const dateTimeFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function toLocalDatetimeInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const activeStageChoices: { value: Exclude<LeadStatus, "converted" | "lost">; label: string }[] = [
  { value: "new", label: leadStatusLabels.new },
  { value: "contacted", label: leadStatusLabels.contacted },
  { value: "visited_assessed", label: leadStatusLabels.visited_assessed },
  { value: "negotiating", label: leadStatusLabels.negotiating },
];

export function LeadDrawer({
  open,
  onClose,
  leadId,
  isAdmin,
  teachers = [],
  onUpdated,
}: {
  open: boolean;
  onClose: () => void;
  leadId?: string;
  isAdmin: boolean;
  teachers?: TeacherOption[];
  onUpdated: () => Promise<void> | void;
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<LeadDetailResponse>();
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const loading = Boolean(open && leadId && detail?.lead.id !== leadId && !error);

  // Follow-up form state
  const [channel, setChannel] = useState<TeacherFollowUpChannel>("wechat");
  const [content, setContent] = useState("");
  const [nextFollowUp, setNextFollowUp] = useState("");
  const [followIntent, setFollowIntent] = useState<LeadIntent>("medium");
  const [followStatus, setFollowStatus] = useState<Exclude<LeadStatus, "converted" | "lost">>("contacted");
  const [followError, setFollowError] = useState("");
  const [followBusy, setFollowBusy] = useState(false);

  // Profile edit state
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editWechat, setEditWechat] = useState("");
  const [editSource, setEditSource] = useState<LeadSource | "">("");
  const [editSourceDetail, setEditSourceDetail] = useState("");
  const [editIntent, setEditIntent] = useState<LeadIntent>("medium");
  const [editGoals, setEditGoals] = useState<string[]>([]);
  const [editNextFollowUp, setEditNextFollowUp] = useState("");
  const [editError, setEditError] = useState("");

  // Sub-dialogs
  const [convertOpen, setConvertOpen] = useState(false);
  const [lostOpen, setLostOpen] = useState(false);
  const [reassignOpen, setReassignOpen] = useState(false);

  const applyDetail = useCallback((res: LeadDetailResponse) => {
    setDetail(res);
    const loaded = res.lead;
    setFollowIntent(loaded.intent_level);
    setFollowStatus(
      loaded.status === "converted" || loaded.status === "lost"
        ? "negotiating"
        : loaded.status === "new"
          ? "contacted"
          : loaded.status,
    );
    setNextFollowUp(toLocalDatetimeInput(loaded.next_follow_up_at));
    setEditName(loaded.name);
    setEditPhone(loaded.phone ?? "");
    setEditWechat(loaded.wechat_id ?? "");
    setEditSource(loaded.source ?? "");
    setEditSourceDetail(loaded.source_detail ?? "");
    setEditIntent(loaded.intent_level);
    setEditGoals(loaded.interest_goals);
    setEditNextFollowUp(toLocalDatetimeInput(loaded.next_follow_up_at));
  }, []);

  const loadDetail = useCallback(async (signal?: AbortSignal) => {
    if (!leadId) return;
    try {
      const res = await request<LeadDetailResponse>(`/api/leads/${leadId}`, { signal });
      if (signal?.aborted) return;
      applyDetail(res);
      setError("");
    } catch (cause) {
      if (!signal?.aborted) setError(errorMessage(cause));
    }
  }, [applyDetail, leadId]);

  useEffect(() => {
    if (!open || !leadId) return;
    const controller = new AbortController();
    void request<LeadDetailResponse>(`/api/leads/${leadId}`, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          applyDetail(res);
          setError("");
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [open, leadId, applyDetail]);

  const lead = detail && detail.lead.id === leadId ? detail.lead : undefined;
  const active = lead ? lead.status !== "converted" && lead.status !== "lost" : false;
  const editable = Boolean(!isAdmin && lead && lead.status !== "converted");

  function handleClose() {
    setEditing(false);
    setFollowError("");
    setEditError("");
    setError("");
    onClose();
  }

  async function saveProfileEdit(event: FormEvent) {
    event.preventDefault();
    if (!lead || actionBusy) return;
    if (!editName.trim()) {
      setEditError("客户姓名不能为空。");
      return;
    }
    if ((lead.phone || lead.wechat_id) && !editPhone.trim() && !editWechat.trim()) {
      setEditError("手机号与微信号不能同时为空。");
      return;
    }
    setActionBusy(true);
    setEditError("");
    try {
      const updated = await send<LeadDetailResponse>(`/api/leads/${lead.id}`, "PATCH", {
        name: editName.trim(),
        phone: editPhone.trim() || null,
        wechat_id: editWechat.trim() || null,
        source: editSource || null,
        source_detail: editSourceDetail.trim() || null,
        intent_level: editIntent,
        interest_goals: editGoals,
        next_follow_up_at: toIsoOffset(editNextFollowUp),
      });
      applyDetail(updated);
      setEditing(false);
      window.dispatchEvent(new CustomEvent("yoga:leads-changed"));
      await onUpdated();
    } catch (cause) {
      setEditError(errorMessage(cause));
    } finally {
      setActionBusy(false);
    }
  }

  async function quickSwitchIntent(intent: LeadIntent) {
    if (!lead || !editable || actionBusy || lead.intent_level === intent) return;
    setActionBusy(true);
    setError("");
    try {
      const updated = await send<LeadDetailResponse>(`/api/leads/${lead.id}`, "PATCH", { intent_level: intent });
      applyDetail(updated);
      window.dispatchEvent(new CustomEvent("yoga:leads-changed"));
      await onUpdated();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setActionBusy(false);
    }
  }

  async function submitFollowUp(event: FormEvent) {
    event.preventDefault();
    if (!lead || followBusy) return;
    if (!content.trim()) {
      setFollowError("请填写本次沟通纪要。");
      return;
    }
    setFollowBusy(true);
    setFollowError("");
    try {
      const updated = await send<LeadDetailResponse>(`/api/leads/${lead.id}/follow-ups`, "POST", {
        channel,
        content: content.trim(),
        intent_level: followIntent,
        status: followStatus,
        next_follow_up_at: toIsoOffset(nextFollowUp),
      });
      applyDetail(updated);
      setContent("");
      window.dispatchEvent(new CustomEvent("yoga:leads-changed"));
      await onUpdated();
    } catch (cause) {
      setFollowError(errorMessage(cause));
    } finally {
      setFollowBusy(false);
    }
  }

  async function startAssessment() {
    if (!lead || actionBusy) return;
    setActionBusy(true);
    setError("");
    try {
      if (lead.assessment_id) {
        if (lead.assessment_status === "draft" || lead.assessment_status === "published") {
          router.push(`/workspace/students/${lead.student_id}/preview?assessment=${lead.assessment_id}`);
        } else {
          router.push(`/workspace/students/${lead.student_id}/intake/${lead.assessment_id}`);
        }
        return;
      }
      const { assessment } = await send<{ assessment: { id: string } }>(`/api/students/${lead.student_id}/assessments`, "POST", {
        kind: "initial",
      });
      window.dispatchEvent(new CustomEvent("yoga:leads-changed"));
      router.push(`/workspace/students/${lead.student_id}/intake/${assessment.id}`);
    } catch (cause) {
      setError(errorMessage(cause));
      setActionBusy(false);
    }
  }

  async function reactivateLead() {
    if (!lead || actionBusy) return;
    setActionBusy(true);
    setError("");
    try {
      const nextStatus: Exclude<LeadStatus, "converted" | "lost"> = lead.assessment_id ? "visited_assessed" : "contacted";
      const updated = await send<LeadDetailResponse>(`/api/leads/${lead.id}`, "PATCH", { status: nextStatus });
      applyDetail(updated);
      window.dispatchEvent(new CustomEvent("yoga:leads-changed"));
      await onUpdated();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <>
      <AppDrawer
        open={open}
        onOpenChange={(next) => { if (!next) handleClose(); }}
        title={lead ? lead.name : "潜客跟进详情"}
        subtitle={lead ? `${leadStatusLabels[lead.status]} · 负责老师：${lead.teacher_name}` : "读取中…"}
        icon={<ClipboardList size={18} aria-hidden="true" />}
        closeLabel="关闭潜客详情"
        maxWidthClass="sm:max-w-[36rem]"
      >
        <div className="grid gap-5">
          <Feedback message={error} />

          {loading && !lead ? (
            <div className="grid gap-3" role="status">
              <div className="h-24 ui-skeleton" />
              <div className="h-40 ui-skeleton" />
            </div>
          ) : lead ? (
            <>
              {/* 顶部操作与状态 */}
              <section className="grid gap-3 rounded-[var(--radius-md)] bg-surface-muted/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-medium text-primary">
                      {leadStatusLabels[lead.status]}
                    </span>
                    {lead.reminder_state && lead.reminder_state !== "scheduled" && (
                      <span
                        className={
                          "rounded-full px-2.5 py-0.5 text-xs font-medium " +
                          (lead.reminder_state === "high_overdue" || lead.reminder_state === "overdue"
                            ? "bg-error-soft text-on-error-soft"
                            : lead.reminder_state === "due_today"
                              ? "bg-warning-soft text-on-warning-soft"
                              : "bg-secondary-soft text-on-secondary-soft")
                        }
                      >
                        {leadReminderLabels[lead.reminder_state]}
                      </span>
                    )}
                    <span className="rounded-full bg-white px-2.5 py-0.5 text-xs text-muted">
                      {lead.source ? leadSourceLabels[lead.source] : "待补来源"}
                    </span>
                  </div>
                  {editable && (
                    <button
                      type="button"
                      onClick={() => setEditing((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      <Pencil size={13} aria-hidden="true" />{editing ? "取消编辑" : "补录 / 编辑资料"}
                    </button>
                  )}
                </div>

                <div className="grid gap-1 break-words text-xs text-muted">
                  <p>
                    联系方式：{lead.phone_display ?? "未留手机"}
                    {lead.wechat_id ? ` · 微信：${lead.wechat_id}` : ""}
                  </p>
                  {lead.source_detail && <p>来源备注：{lead.source_detail}</p>}
                  {lead.interest_goals.length > 0 && <p>初步诉求：{lead.interest_goals.join(" / ")}</p>}
                  {lead.next_follow_up_at && (
                    <p className="tabular-nums text-ink">
                      下次跟进：{dateTimeFormatter.format(new Date(lead.next_follow_up_at))}
                    </p>
                  )}
                  {lead.status === "lost" && lead.lost_reason && (
                    <p className="text-on-warning-soft">
                      流失原因：{leadLostReasonLabels[lead.lost_reason]}
                      {lead.lost_note ? `（${lead.lost_note}）` : ""}
                    </p>
                  )}
                </div>

                {editable && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="mr-1 text-xs text-muted">意向度：</span>
                    {leadIntents.map((intent) => (
                      <button
                        key={intent}
                        type="button"
                        disabled={actionBusy}
                        aria-pressed={lead.intent_level === intent}
                        onClick={() => void quickSwitchIntent(intent)}
                        className={
                          "min-h-8 rounded-full px-3 py-1 text-xs font-medium transition-colors " +
                          (lead.intent_level === intent
                            ? intent === "high"
                              ? "bg-error text-white"
                              : "bg-primary text-white"
                            : "bg-white text-muted hover:bg-primary-soft hover:text-primary")
                        }
                      >
                        {leadIntentLabels[intent]}
                      </button>
                    ))}
                  </div>
                )}

                {/* 主动作区 */}
                <div className="flex flex-wrap gap-2 pt-1">
                  {!isAdmin && active && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void startAssessment()}
                      className="ui-button ui-button--secondary"
                    >
                      <Camera size={15} aria-hidden="true" />
                      {lead.assessment_status === "draft" || lead.assessment_status === "published"
                        ? "查看体态报告"
                        : lead.assessment_id
                          ? "继续采集评估"
                          : "发起体态评估"}
                    </button>
                  )}
                  {isAdmin && lead.assessment_id && (
                    <Link
                      href={`/workspace/students/${lead.student_id}/preview?assessment=${lead.assessment_id}`}
                      className="ui-button ui-button--secondary"
                    >
                      查看评估报告
                    </Link>
                  )}
                  {!isAdmin && active && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => setConvertOpen(true)}
                      className="ui-button ui-button--primary max-sm:w-full"
                    >
                      <CheckCircle2 size={15} aria-hidden="true" />确认成交 · 转为正式会员
                    </button>
                  )}
                  {!isAdmin && active && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => setLostOpen(true)}
                      className="ui-button ui-button--secondary text-muted"
                    >
                      <UserX size={15} aria-hidden="true" />标记流失
                    </button>
                  )}
                  {!isAdmin && lead.status === "lost" && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void reactivateLead()}
                      className="ui-button ui-button--primary"
                    >
                      <RotateCcw size={15} aria-hidden="true" />重新激活线索
                    </button>
                  )}
                  {lead.status === "converted" && (
                    <Link href={`/workspace/students/${lead.student_id}/preview`} className="ui-button ui-button--primary">
                      <BadgeCheck size={15} aria-hidden="true" />前往正式会员报告
                    </Link>
                  )}
                  {isAdmin && lead.status !== "converted" && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => setReassignOpen(true)}
                      className="ui-button ui-button--secondary"
                    >
                      <UserCheck size={15} aria-hidden="true" />移交线索
                    </button>
                  )}
                </div>
              </section>

              {/* 补录 / 编辑基础资料表单 */}
              {editing && editable && (
                <form className="grid gap-3 rounded-[var(--radius-md)] border border-[var(--divider)] bg-white p-4" onSubmit={(event) => void saveProfileEdit(event)}>
                  <h3 className="text-sm font-semibold text-ink">编辑潜客资料</h3>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <label className="grid gap-1 text-xs font-medium text-ink sm:col-span-2">
                      <span>姓名 *</span>
                      <AppInput value={editName} maxLength={100} onChange={(e) => setEditName(e.target.value)} />
                    </label>
                    <label className="grid gap-1 text-xs font-medium text-ink">
                      <span>手机号</span>
                      <AppInput value={editPhone} maxLength={32} onChange={(e) => setEditPhone(e.target.value)} />
                    </label>
                    <label className="grid gap-1 text-xs font-medium text-ink">
                      <span>微信号</span>
                      <AppInput value={editWechat} maxLength={64} onChange={(e) => setEditWechat(e.target.value)} />
                    </label>
                    <div className="grid gap-1 text-xs font-medium text-ink">
                      <span>线索来源</span>
                      <AppSelect
                        ariaLabel="编辑线索来源"
                        value={editSource}
                        onValueChange={(value) => setEditSource(value as LeadSource | "")}
                        options={[
                          { value: "", label: "暂不选择" },
                          ...leadSources.map((key) => ({ value: key, label: leadSourceLabels[key] })),
                        ]}
                      />
                    </div>
                    <label className="grid gap-1 text-xs font-medium text-ink">
                      <span>来源备注</span>
                      <AppInput value={editSourceDetail} maxLength={120} onChange={(e) => setEditSourceDetail(e.target.value)} />
                    </label>
                  </div>
                  <Goals value={editGoals} onChange={setEditGoals} />
                  <div className="grid gap-1 text-xs font-medium text-ink">
                    <span>下次跟进时间</span>
                    <AppDatePicker
                      ariaLabel="编辑下次跟进时间"
                      mode="datetime"
                      value={editNextFollowUp}
                      onChange={setEditNextFollowUp}
                    />
                  </div>
                  <Feedback message={editError} />
                  <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" disabled={actionBusy} onClick={() => setEditing(false)} className="ui-button ui-button--secondary">
                      取消
                    </button>
                    <button type="submit" disabled={actionBusy} className="ui-button ui-button--primary">
                      {actionBusy ? "保存中…" : "保存资料"}
                    </button>
                  </div>
                </form>
              )}

              {/* 快捷记跟进表单（仅老师且活跃线索） */}
              {!isAdmin && active && (
                <form className="grid gap-3 rounded-[var(--radius-md)] border border-[var(--divider)] bg-white p-4" onSubmit={(event) => void submitFollowUp(event)}>
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                    <MessageSquarePlus size={16} className="text-primary" aria-hidden="true" />
                    <span>记跟进</span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {teacherFollowUpChannels.map((ch) => (
                      <button
                        key={ch}
                        type="button"
                        aria-pressed={channel === ch}
                        onClick={() => setChannel(ch)}
                        className={
                          "min-h-8 rounded-full px-3 py-1 text-xs font-medium transition-colors " +
                          (channel === ch
                            ? "bg-primary-soft text-primary"
                            : "bg-surface-muted text-muted hover:bg-surface-container")
                        }
                      >
                        {leadFollowUpChannelLabels[ch]}
                      </button>
                    ))}
                  </div>

                  <label className="grid gap-1 text-xs font-medium text-ink">
                    <span>沟通纪要 *</span>
                    <AppTextarea
                      rows={2}
                      maxLength={1000}
                      value={content}
                      placeholder="例如：认可圆肩体态评估报告，对比 36 节和 48 节，约定周三再确认。"
                      onChange={(event) => setContent(event.target.value)}
                    />
                  </label>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div className="grid gap-1 text-xs font-medium text-ink">
                      <span>跟进后阶段</span>
                      <AppSelect
                        ariaLabel="跟进后阶段"
                        value={followStatus}
                        onValueChange={(value) => setFollowStatus(value as Exclude<LeadStatus, "converted" | "lost">)}
                        options={activeStageChoices}
                      />
                    </div>
                    <div className="grid gap-1 text-xs font-medium text-ink">
                      <span>跟进后意向度</span>
                      <AppSelect
                        ariaLabel="跟进后意向度"
                        value={followIntent}
                        onValueChange={(value) => setFollowIntent(value as LeadIntent)}
                        options={leadIntents.map((intent) => ({ value: intent, label: leadIntentLabels[intent] }))}
                      />
                    </div>
                  </div>

                  <div className="grid gap-1.5 text-xs font-medium text-ink">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1">
                        <CalendarClock size={13} className="text-primary" aria-hidden="true" />下次跟进时间
                      </span>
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
                      ariaLabel="本次预约下次跟进时间"
                      mode="datetime"
                      value={nextFollowUp}
                      placeholder="选填，点击选择日期与时间"
                      onChange={setNextFollowUp}
                    />
                  </div>

                  <Feedback message={followError} />

                  <div className="flex flex-wrap justify-end gap-2">
                    <button type="submit" disabled={followBusy} className="ui-button ui-button--primary max-sm:w-full">
                      {followBusy ? "正在记录…" : <>提交跟进 <ArrowRight size={14} aria-hidden="true" /></>}
                    </button>
                  </div>
                </form>
              )}

              {/* 时间轴 */}
              <section className="grid gap-3">
                <h3 className="text-sm font-semibold text-ink">跟进与促单时间轴</h3>
                {detail?.events.length ? (
                  <ol className="grid gap-2.5">
                    {detail.events.map((item) => (
                      <li
                        key={item.id}
                        className="grid gap-1 rounded-[var(--radius-sm)] border border-[var(--divider)] bg-white px-3.5 py-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <strong className="font-semibold text-ink">{item.title}</strong>
                            {item.channel && (
                              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] text-muted">
                                {leadFollowUpChannelLabels[item.channel]}
                              </span>
                            )}
                            {item.author_name && <span className="text-muted">· {item.author_name}</span>}
                          </div>
                          <time className="text-meta tabular-nums" dateTime={item.created_at}>
                            {dateTimeFormatter.format(new Date(item.created_at))}
                          </time>
                        </div>
                        {item.detail && <p className="break-words leading-5 text-ink">{item.detail}</p>}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="rounded-[var(--radius-sm)] bg-surface-muted/60 px-3.5 py-3 text-xs text-muted">
                    暂无跟进记录，写下第一条沟通纪要或直接发起体态评估。
                  </p>
                )}
              </section>
            </>
          ) : null}
        </div>
      </AppDrawer>

      {lead && (
        <>
          <ConvertMemberDialog
            open={convertOpen}
            onOpenChange={setConvertOpen}
            leadId={lead.id}
            name={lead.name}
            onConverted={async () => {
              await loadDetail();
              await onUpdated();
            }}
          />
          <MarkLostDialog
            open={lostOpen}
            onOpenChange={setLostOpen}
            leadId={lead.id}
            name={lead.name}
            onMarked={async () => {
              await loadDetail();
              await onUpdated();
            }}
          />
          <ReassignLeadDialog
            open={reassignOpen}
            onOpenChange={setReassignOpen}
            leadId={lead.id}
            name={lead.name}
            currentTeacherId={lead.teacher_id}
            teachers={teachers}
            onReassigned={async () => {
              handleClose();
              await onUpdated();
            }}
          />
        </>
      )}
    </>
  );
}

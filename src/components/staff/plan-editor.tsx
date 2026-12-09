"use client";

import { ChevronDown, Pencil, Plus, X } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";
import { planSchema, type Assessment, type Comment, type Plan, type PlanContent, type Publication } from "@/lib/contracts";
import { PlanDiagram } from "@/components/plan-diagram";
import { Comments } from "./comments";
import { CourseSchedule } from "./course-schedule";
import { Goals } from "./goals";
import { PlanGuidance } from "./plan-guidance";
import { errorMessage, send } from "./request";
import { Button, DateText, Feedback, Field, Input, Panel, Status, Textarea } from "./ui";
import styles from "./plan-editor.module.css";

type Direction = NonNullable<PlanContent["trainingDirections"]>[number];
const emptyDirection: Direction = { title: "", guidance: "" };

function ReadablePlan({ plan }: { plan: PlanContent }) {
  const directions = plan.trainingDirections;
  return (
    <div className={styles.training}>
      {plan.rationale && (
        <div className={styles.rationale}>
          <h3>训练如何帮助改善</h3>
          <p className={styles.copy}>{plan.rationale}</p>
        </div>
      )}
      {directions.length > 0 ? (
        <ul className={styles.directions} role="list">
          {directions.map(({ title, target, guidance }, index) => (
            <li key={index} className={styles.direction}>
              <h3>{title}</h3>
              {target ? (
                <dl className={styles.directionFields}>
                  <div><dt>改善目标</dt><dd className={styles.copy}>{target}</dd></div>
                  {guidance && <div><dt>具体做法</dt><dd className={styles.copy}>{guidance}</dd></div>}
                </dl>
              ) : guidance && guidance !== title && <p className={styles.copy}>{guidance}</p>}
            </li>
          ))}
        </ul>
      ) : <p className={styles.bodyNote}>这版方案暂无训练建议。</p>}
    </div>
  );
}

function ReadablePhase({ content }: { content: PlanContent }) {
  return (
    <Panel className={styles.phasePanel} title="复测安排">
      <div className={styles.summary}>
        <div className={styles.goalGroup}>
          <h3>训练目标</h3>
          <ul className={styles.goals} role="list">
            {content.goals.map((goal, index) => <li key={index}>{goal}</li>)}
          </ul>
        </div>
        <dl className={styles.date}>
          <dt>预计复测</dt>
          <dd>{content.expectedAt ? <DateText value={content.expectedAt} /> : "未安排"}</dd>
        </dl>
        <p className={styles.bodyNote}>阶段结束后复拍正面、背面和侧面，沿用前次的机位和拍摄侧别。</p>
      </div>
    </Panel>
  );
}

export function PlanEditor({
  plan,
  assessment,
  comments,
  editable,
  reload,
  onOpenPlan,
  studentId,
}: {
  plan: Plan;
  assessment?: Assessment;
  comments: Comment[];
  editable: boolean;
  reload: () => Promise<unknown>;
  onOpenPlan: (id: string) => void;
  studentId: string;
}) {
  const [savedVersion, setSavedVersion] = useState<Plan>();
  const activePlan = savedVersion && savedVersion.revision >= plan.revision && plan.status === "draft"
    ? savedVersion : plan;
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(plan.content);
  const [editRevision, setEditRevision] = useState(plan.revision);
  const [scheduleRevision, setScheduleRevision] = useState<number>();
  const [publishSummary, setPublishSummary] = useState(false);
  const [busy, setBusy] = useState<"save" | "publish" | "revise">();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const publishDialog = useRef<HTMLDialogElement>(null);
  const publishRevision = useRef<number>(null);
  const draft = activePlan.status === "draft";
  const writable = draft && editable;
  const editMode = writable && editing;
  const result = assessment?.result;
  const reviewNotes = result?.reviewNotes.filter(Boolean) ?? [];
  const candidateSummary = assessment?.publication ? undefined : result?.summary;
  const endpoint = "/api/plans/" + activePlan.id;
  const directions = content.trainingDirections;
  const preview = useDeferredValue(editMode ? content : activePlan.content);

  function startEditing() {
    setContent(activePlan.content);
    setEditRevision(activePlan.revision);
    setEditing(true);
    setError("");
    setNotice("");
    heading.current?.focus({ preventScroll: true });
  }

  function stopEditing() {
    setEditing(false);
    setError("");
    heading.current?.focus({ preventScroll: true });
  }

  function updateDirection(index: number, patch: Partial<Direction>) {
    setContent((current) => ({
      ...current,
      trainingDirections: current.trainingDirections.map((item, position) => position === index ? { ...item, ...patch } : item),
    }));
  }

  async function save() {
    const validation = planSchema.safeParse(content);
    if (!validation.success) {
      const issue = validation.error.issues[0];
      const errors: Record<string, string> = {
        goals: "请至少选择一个训练目标。",
        rationale: "请检查训练改善说明。",
        trainingDirections: "请填写训练方向的标题和具体做法。",
        nutrition: "请检查饮食计划，并为每项餐次填写名称与搭配建议。",
        recovery: "请检查睡眠与恢复计划，并为每项建议填写重点与具体做法。",
      };
      setError(errors[String(issue.path[0])] ?? "请检查方案内容后重新保存。");
      return;
    }
    setBusy("save");
    setError("");
    setNotice("");
    try {
      const revision = scheduleRevision === editRevision + 1 && activePlan.revision === scheduleRevision ? scheduleRevision : editRevision;
      const { plan: saved } = await send<{ plan: Plan }>(endpoint, "PATCH", { revision, content: validation.data });
      setSavedVersion(saved);
      stopEditing();
      setNotice(activePlan.content.schedule?.length && !saved.content.schedule?.length
        ? "计划草案已保存。建议已更新，可以重新生成详细排课。"
        : "计划草案已保存。");
      await reload();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(undefined);
    }
  }

  function confirmPublish() {
    setNotice("");
    setError("");
    setPublishSummary(false);
    publishRevision.current = activePlan.revision;
    publishDialog.current?.showModal();
  }

  async function publish() {
    const revision = publishRevision.current;
    if (revision === null) return;
    const publication: Publication | undefined = publishSummary && candidateSummary
      ? { summary: candidateSummary, metrics: false, photoViews: [], observations: [], highlights: false }
      : undefined;
    setBusy("publish");
    setError("");
    try {
      const { plan: published } = await send<{ plan: Plan }>(endpoint + "/publish", "POST", {
        revision, publication,
      });
      publishDialog.current?.close();
      setSavedVersion(published);
      setNotice("计划已发布，学生可以查看此版本。");
      await reload();
      onOpenPlan(published.id);
    } catch (cause) {
      publishDialog.current?.close();
      setError(errorMessage(cause));
    } finally {
      setBusy(undefined);
    }
  }

  async function revise() {
    setBusy("revise");
    setError("");
    try {
      const { plan: next } = await send<{ plan: Plan }>(endpoint + "/revise", "POST", {});
      await reload();
      onOpenPlan(next.id);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <div className={styles.plan}>
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <h2 ref={heading} tabIndex={-1}>第 {activePlan.stage} 阶段计划</h2>
          <div className={styles.headerMeta}>
            <span className={styles.mastStatus} data-draft={draft}>{draft ? "草案" : "已发布"}</span>
            <span>{draft ? "创建于" : "发布于"} <DateText value={activePlan.publishedAt ?? activePlan.createdAt} /></span>
          </div>
        </div>
        {editable && (
          <div className={styles.actions}>
            {editMode ? (
              <>
                <Button className={styles.mastSecondary} kind="secondary" disabled={Boolean(busy)} onClick={stopEditing}>取消编辑</Button>
                <Button className={styles.mastPrimary} disabled={Boolean(busy)} onClick={save}>{busy === "save" ? "正在保存…" : "保存草案"}</Button>
              </>
            ) : writable ? (
              <>
                <Button className={styles.mastSecondary} kind="secondary" disabled={Boolean(busy)} onClick={startEditing}><Pencil size={15} aria-hidden="true" />编辑方案</Button>
                <Button className={styles.mastPrimary} disabled={Boolean(busy)} onClick={confirmPublish}>{busy === "publish" ? "正在发布…" : "发布方案"}</Button>
              </>
            ) : (
              <Button className={styles.mastSecondary} kind="secondary" disabled={Boolean(busy)} onClick={revise}>基于此版修改</Button>
            )}
          </div>
        )}
      </header>
      <Feedback message={error} />
      <Feedback message={notice} tone="success" />
      <div className={styles.layout}>
        <div className={styles.mainTraining}>
          {editMode ? (
            <Panel className={styles.folio} title="训练建议">
              <fieldset disabled={Boolean(busy)} className={styles.editBody}>
                <Field label="训练如何帮助改善">
                  <Textarea rows={3} maxLength={1000} value={content.rationale ?? ""} onChange={(event) => setContent((current) => ({ ...current, rationale: event.target.value || undefined }))} />
                </Field>
                {directions.map((direction, index) => (
                  <fieldset key={index} className={styles.editCard}>
                    <legend>训练方向 {index + 1}</legend>
                    <div className="grid items-end gap-2 grid-cols-[minmax(0,1fr)_auto]">
                      <Field label="训练方向">
                        <Input required maxLength={100} value={direction.title} onChange={(event) => updateDirection(index, { title: event.target.value })} />
                      </Field>
                      {directions.length > 1 && (
                        <Button
                          kind="plain"
                          className="min-w-11 px-1"
                          aria-label={`移除训练方向 ${index + 1}`}
                          onClick={() => setContent((current) => ({
                            ...current, trainingDirections: current.trainingDirections.filter((_, position) => position !== index),
                          }))}
                        >
                          <X size={16} aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                    <Field label="改善目标（可选）">
                      <Textarea rows={2} maxLength={300} value={direction.target ?? ""} onChange={(event) => updateDirection(index, { target: event.target.value || undefined })} />
                    </Field>
                    <Field label="具体做法">
                      <Textarea required rows={3} maxLength={600} value={direction.guidance} onChange={(event) => updateDirection(index, { guidance: event.target.value })} />
                    </Field>
                  </fieldset>
                ))}
                <div>
                  <Button
                    kind="secondary"
                    disabled={directions.length >= 6}
                    onClick={() => setContent((current) => ({
                      ...current, trainingDirections: [...current.trainingDirections, emptyDirection],
                    }))}
                  >
                    <Plus size={16} aria-hidden="true" /> 添加训练方向
                  </Button>
                </div>
              </fieldset>
            </Panel>
          ) : (
            <Panel className={styles.folio} title="训练建议">
              <ReadablePlan plan={activePlan.content} />
            </Panel>
          )}
        </div>
        <aside className={styles.phase} aria-label="阶段目标与复测安排">
          {editMode ? <Panel className={styles.phasePanel} title="阶段目标与复测安排">
            <fieldset disabled={Boolean(busy)} className={styles.editBody}>
              <Goals value={content.goals} onChange={(goals) => setContent((current) => ({ ...current, goals }))} />
              <Field label="预计复测日期" hint="阶段结束后用相同机位、距离和侧别复拍三视图。">
                <Input type="date" value={content.expectedAt ?? ""} onChange={(event) => setContent((current) => ({ ...current, expectedAt: event.target.value || null }))} />
              </Field>
            </fieldset>
          </Panel> : <ReadablePhase content={activePlan.content} />}
        </aside>
        <div className={styles.guidance}>
          <PlanGuidance
            content={editMode ? content : activePlan.content}
            onChange={editMode ? (patch) => setContent((current) => ({ ...current, ...patch })) : undefined}
            busy={Boolean(busy)}
          />
        </div>
      </div>
      <Panel className={styles.folio}>
        <div className={styles.mapInset}>
          <PlanDiagram plan={preview} download={editable} />
        </div>
      </Panel>
      {result && (
        <details className={styles.evidence}>
          <summary>
            <span>评估依据</span>
            {reviewNotes.length > 0 && <Status tone="warm">{reviewNotes.length} 项待复核</Status>}
            <ChevronDown size={17} aria-hidden="true" />
          </summary>
          <div className={styles.evidenceBody}>
            <p className={styles.copy}>{result.summary}</p>
            {reviewNotes.length > 0 && (
              <ul className={styles.evidenceNotes}>
                {reviewNotes.map((note, index) => <li key={index} className={styles.copy}>{note}</li>)}
              </ul>
            )}
          </div>
        </details>
      )}
      <CourseSchedule
        plan={activePlan}
        writable={writable}
        editing={editMode}
        busy={Boolean(busy)}
        reload={reload}
        onGeneratedRevision={setScheduleRevision}
      />
      {!draft && <Comments comments={comments} targetType="plan" targetId={activePlan.id} studentId={studentId} editable={editable} reload={reload} />}
      {writable && (
        <dialog
          ref={publishDialog}
          className={styles.dialog}
          aria-label="发布阶段计划"
          onCancel={(event) => { if (busy === "publish") event.preventDefault(); }}
        >
          <form onSubmit={(event) => { event.preventDefault(); void publish(); }}>
            <h2>发布第 {activePlan.stage} 阶段计划</h2>
            <p className="text-sm leading-6">发布后，学生可通过分享链接查看这一版训练、饮食和休息建议。</p>
            {candidateSummary && (
              <div className={styles.rationale}>
                <label className={styles.publishSummary}>
                  <input type="checkbox" checked={publishSummary} disabled={Boolean(busy)} onChange={(event) => setPublishSummary(event.target.checked)} />
                  同时发布评估摘要（仅摘要）
                </label>
                {publishSummary && <p className={styles.copy}>{candidateSummary}</p>}
              </div>
            )}
            <div className={styles.actions}>
              <Button kind="secondary" disabled={Boolean(busy)} onClick={() => publishDialog.current?.close()}>取消</Button>
              <Button type="submit" disabled={Boolean(busy)}>{busy === "publish" ? "正在发布…" : "确认发布"}</Button>
            </div>
          </form>
        </dialog>
      )}
    </div>
  );
}

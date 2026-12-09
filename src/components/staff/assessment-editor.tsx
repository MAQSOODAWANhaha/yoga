"use client";

import Image from "next/image";
import { ArrowRight, ArrowUpRight, Camera, ChevronDown, ClipboardCheck } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { assessmentIntakeProgress, intakeMeasurementLabels } from "@/lib/assessment-intake";
import {
  assessmentInputSchema,
  blankAssessment,
  photoLabels,
  photoViews,
  type Assessment,
  type AssessmentInput,
  type AssessmentResult,
  type Comment,
  type Photo,
  type PhotoView,
  type Plan,
} from "@/lib/contracts";
import { Comments } from "./comments";
import { AssessmentIntake } from "./assessment-intake";
import { errorMessage, request, send } from "./request";
import { Button, DateText, Feedback, Field, Panel, Status, Textarea } from "./ui";
import findingsStyles from "./assessment-findings.module.css";

const observationSources = {
  photo: "照片观察",
  metric: "测量记录",
  reported: "学生反馈",
  record: "档案记录",
} as const;

export function recentPhoto(assessment: Assessment | undefined, view: PhotoView) {
  return assessment?.photos.filter((photo) => photo.view === view).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

function PhotoFrame({ photo, alt }: { photo?: Photo; alt: string }) {
  return (
    <div className={findingsStyles.photoFrame}>
      {photo ? (
        <Image fill unoptimized loading="lazy" sizes="(min-width: 1280px) 26vw, 82vw" className="object-contain" src={"/api/photos/" + photo.id} alt={alt} />
      ) : (
        <span className={findingsStyles.photoPlaceholder}><Camera size={22} strokeWidth={1.4} aria-hidden="true" />暂无照片</span>
      )}
    </div>
  );
}

function ComparePhotos({ assessment, previous }: { assessment: Assessment; previous?: Assessment }) {
  const [view, setView] = useState<PhotoView>("front");
  const [period, setPeriod] = useState<"previous" | "current">("current");
  if (!previous) {
    return <Panel title="三视图对比"><p className="p-4 text-sm leading-6 text-[#566158] md:p-5">暂无已完成的上次评估可供对比。</p></Panel>;
  }
  const periods = [
    { id: "previous", title: previous.kind === "initial" ? "上次 · 初评" : "上次 · 阶段复测", record: previous },
    { id: "current", title: "本次", record: assessment },
  ] as const;
  const previousSide = recentPhoto(previous, "side")?.side;
  const currentSide = recentPhoto(assessment, "side")?.side;
  return (
    <Panel title="三视图对比" className={findingsStyles.comparison}>
      <div className={findingsStyles.sectionBody}>
        <div className={findingsStyles.compareControls}>
          <div role="group" className={findingsStyles.choiceGroup} aria-label="对比视角">
            {photoViews.map((item) => <button key={item} type="button" aria-pressed={view === item} onClick={() => setView(item)}>{photoLabels[item]}</button>)}
          </div>
          <div role="group" className={`${findingsStyles.choiceGroup} ${findingsStyles.periodChoices}`} aria-label="对比时间">
            {periods.map(({ id, title }) => <button key={id} type="button" aria-pressed={period === id} onClick={() => setPeriod(id)}>{title}</button>)}
          </div>
        </div>
        <div className={findingsStyles.comparisonPair}>
          {periods.map(({ id, title, record }) => {
            const photo = recentPhoto(record, view);
            return (
              <figure key={id} data-selected={period === id || undefined}>
                <figcaption>
                  <strong>{title}</strong>
                  <DateText value={record.createdAt} />
                  {photo?.side && <span>{photo.side === "left" ? "左侧" : "右侧"}</span>}
                </figcaption>
                <PhotoFrame photo={photo} alt={title + " · " + photoLabels[view] + "照片"} />
              </figure>
            );
          })}
        </div>
        {view === "side" && previousSide && currentSide && previousSide !== currentSide &&
          <Feedback tone="notice" message="所拍侧别不同，侧面变化需要复核。" />}
      </div>
    </Panel>
  );
}

function AssessmentFindings({ result, review, plan, evidence, onOpenPlan, onOpenPhotoEvidence }: {
  result: AssessmentResult;
  review: boolean;
  plan?: Plan;
  evidence: Photo[];
  onOpenPlan: (id: string) => void;
  onOpenPhotoEvidence: () => void;
}) {
  const notes = result.reviewNotes.filter((note) => note.trim());
  const highlights = result.highlights ?? [];

  return (
    <Panel
      className={findingsStyles.panel}
      title={review ? "复测摘要与观察" : "初评摘要与观察"}
      action={plan && (
        <Button kind="secondary" onClick={() => onOpenPlan(plan.id)}>
          {plan.status === "draft" ? "查看计划草案" : "查看阶段计划"}<ArrowRight size={15} aria-hidden="true" />
        </Button>
      )}
    >
      <div className={findingsStyles.body}>
        <div className={findingsStyles.lead} data-evidence={evidence.length > 0 || undefined}>
          <div className={findingsStyles.summary}>
            <h3>评估摘要</h3>
            <p>{result.summary}</p>
          </div>
          {evidence.length > 0 && (
            <div className={findingsStyles.evidenceShelf}>
              <h3>原始照片</h3>
              <div className={findingsStyles.evidencePhotos}>
                {evidence.map((photo) => (
                  <a key={photo.id} href={`#photo-${photo.view}`} aria-label={`查看${photoLabels[photo.view]}原始照片`} onClick={onOpenPhotoEvidence}>
                    <span className={findingsStyles.evidenceImage}>
                      <Image fill unoptimized loading="lazy" sizes="120px" className="object-contain" src={`/api/photos/${photo.id}`} alt="" />
                    </span>
                    <span>{photoLabels[photo.view]}<ArrowUpRight size={13} aria-hidden="true" /></span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>

        {result.observations.length > 0 && (
          <div className={findingsStyles.observations}>
            <h3 className={findingsStyles.sectionHeading}>身体观察</h3>
            <ul className={findingsStyles.cards}>
              {result.observations.map((item, index) => {
                const title = item.title || (item.view ? `${photoLabels[item.view]}观察` : undefined);
                const source = item.source ?? (item.view ? "photo" : undefined);
                const needsReview = item.comparable === false;
                return (
                  <li key={index} className={findingsStyles.card} data-source={source}>
                    {title && <h4>{title}</h4>}
                    {(source || needsReview) && (
                      <div className={findingsStyles.badges}>
                        {item.view && (
                          <a href={"#photo-" + item.view} className={findingsStyles.badge} data-source="photo" onClick={onOpenPhotoEvidence}>
                            <Camera size={14} aria-hidden="true" />{photoLabels[item.view]}照片
                          </a>
                        )}
                        {source && (source !== "photo" || !item.view) && (
                          <span className={findingsStyles.badge} data-source={source}>{observationSources[source]}</span>
                        )}
                        {needsReview && <span className={findingsStyles.caution}>待复核</span>}
                      </div>
                    )}
                    <p className={findingsStyles.findingText}>{item.text}</p>
                    {(item.evidence || item.impact) && (
                      <dl className={findingsStyles.facts}>
                        {item.evidence && <div><dt>数据与依据</dt><dd>{item.evidence}</dd></div>}
                        {item.impact && <div><dt>日常影响</dt><dd>{item.impact}</dd></div>}
                      </dl>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {(notes.length > 0 || highlights.length > 0) && (
          <div className={findingsStyles.followup}>
            {notes.length > 0 && (
              <div className={findingsStyles.review}>
                <h3><ClipboardCheck size={18} aria-hidden="true" /> 待老师复核</h3>
                <ul>{notes.map((note, index) => <li key={index}>{note}</li>)}</ul>
              </div>
            )}
            {highlights.length > 0 && (
              <div className={findingsStyles.highlights}>
                <h3>身体优势</h3>
                <ul>{highlights.map((item, index) => <li key={index}>{item}</li>)}</ul>
              </div>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}

function PublicationPanel({ assessment, reload }: { assessment: Assessment & { result: NonNullable<Assessment["result"]> }; reload: () => Promise<unknown> }) {
  const [summary, setSummary] = useState(assessment.publication?.summary ?? assessment.result.summary);
  const [showSummary, setShowSummary] = useState(Boolean(assessment.publication?.summary));
  const [metrics, setMetrics] = useState(assessment.publication?.metrics ?? false);
  const [views, setViews] = useState<PhotoView[]>(assessment.publication?.photoViews ?? []);
  const [observations, setObservations] = useState<number[]>(assessment.publication?.observations ?? []);
  const [highlights, setHighlights] = useState(assessment.publication?.highlights ?? false);
  const [details, setDetails] = useState(assessment.publication?.details ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const review = assessment.kind === "review";
  const label = review ? "复测" : "初评";
  const canShareHighlights = Boolean(assessment.result.highlights?.length);
  const canShareDetails = Boolean(assessment.result.details);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    const publishedSummary = summary.trim();
    if (showSummary && !publishedSummary) {
      setError(`请填写要发布的${label}摘要。`);
      return;
    }
    setBusy(true);
    try {
      const { publication } = await send<{ publication: Assessment["publication"] }>("/api/assessments/" + assessment.id + "/publication", "PATCH", {
        summary: showSummary ? publishedSummary : null,
        metrics: !review && metrics,
        photoViews: views,
        observations,
        highlights: canShareHighlights && highlights,
        details: canShareDetails && details,
      });
      await reload();
      setNotice(publication ? `${label}可见范围已更新。` : `学生端已隐藏此份${label}。`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={`发布${label}`} className={findingsStyles.publication} action={assessment.publication ? <Status tone="green">已设置可见范围</Status> : <Status>未向学生发布</Status>}>
      <form className={findingsStyles.sectionBody} onSubmit={submit}>
        <p className={findingsStyles.helper}>选中的内容会出现在学生的专属页面。取消全部勾选并保存，可隐藏这份评估。</p>
        <fieldset disabled={busy} className={findingsStyles.publicationGrid}>
          <div className={findingsStyles.scopeChoices}>
            <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
              <input type="checkbox" className="size-4 shrink-0 accent-[#23473b]" checked={showSummary} onChange={(event) => setShowSummary(event.target.checked)} />
              发布{label}摘要
            </label>
            {showSummary && <div className="pb-2"><Field label={`${label}摘要`}><Textarea required maxLength={4000} rows={4} value={summary} onChange={(event) => setSummary(event.target.value)} /></Field></div>}
            {!review && <label className="flex min-h-11 items-center gap-2 border-t border-[#d9ded4] text-sm font-semibold">
              <input type="checkbox" className="size-4 shrink-0 accent-[#23473b]" aria-label="发布身体数据" aria-describedby="assessment-metric-scope" checked={metrics} onChange={(event) => setMetrics(event.target.checked)} />
              发布身体数据
              <span id="assessment-metric-scope" className="text-xs font-normal text-muted">含已录入的年龄、性别和测量值</span>
            </label>}
            {canShareHighlights && <label className="flex min-h-11 items-center gap-2 border-t border-[#d9ded4] text-sm font-semibold">
              <input type="checkbox" className="size-4 shrink-0 accent-[#23473b]" checked={highlights} onChange={(event) => setHighlights(event.target.checked)} />
              发布身体优势
            </label>}
            {canShareDetails && <label className="flex min-h-11 items-center gap-2 border-t border-[#d9ded4] text-sm font-semibold">
              <input type="checkbox" className="size-4 shrink-0 accent-[#23473b]" checked={details} onChange={(event) => setDetails(event.target.checked)} />
              发布评估分析详情
            </label>}
          </div>
          <div className={findingsStyles.publishEvidence}>
            {assessment.result.observations.length > 0 && <fieldset className={findingsStyles.publishGroup}>
              <legend className="px-1 text-sm font-semibold">选择发布的观察</legend>
              {assessment.result.observations.map((item, index) => (
                <label key={index} className="flex min-h-11 items-center gap-2 border-b border-[#d9ded4] py-1.5 text-sm leading-6 last:border-b-0">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-[#23473b]"
                    checked={observations.includes(index)}
                    onChange={(event) => setObservations((current) => event.target.checked ? [...current, index] : current.filter((item) => item !== index))}
                  />
                  <span className="min-w-0 break-words">{item.title || item.text}</span>
                </label>
              ))}
            </fieldset>}
            <fieldset className={findingsStyles.publishGroup}>
              <legend className="px-1 text-sm font-semibold">{review ? "发布本次照片" : "发布初评照片"}</legend>
              <div className="flex flex-wrap gap-x-4">
                {photoViews.map((view) => (
                  <label key={view} className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-[#23473b]"
                      checked={views.includes(view)}
                      disabled={!recentPhoto(assessment, view)}
                      onChange={(event) => setViews((current) => event.target.checked ? [...current, view] : current.filter((item) => item !== view))}
                    />
                    发布{photoLabels[view]}照片
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        </fieldset>
        <Feedback message={error} />
        <Feedback tone="success" message={notice} />
        <div className={findingsStyles.formActions}><Button type="submit" disabled={busy}>{busy ? "正在保存…" : "保存发布范围"}</Button></div>
      </form>
    </Panel>
  );
}

export function AssessmentEditor({
  assessment,
  assessments,
  plans,
  comments,
  editable,
  reload,
  onOpenPlan,
  studentId,
  studentName,
  standalone = false,
}: {
  assessment: Assessment;
  assessments: Assessment[];
  plans: Plan[];
  comments: Comment[];
  editable: boolean;
  reload: () => Promise<unknown>;
  onOpenPlan: (id: string) => void;
  studentId: string;
  studentName: string;
  standalone?: boolean;
}) {
  const [data, setData] = useState<AssessmentInput>(assessment.data);
  const [side, setSide] = useState<NonNullable<Photo["side"]> | "">(recentPhoto(assessment, "side")?.side ?? "");
  const [busy, setBusy] = useState<"save" | "generate" | PhotoView>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const intakeDisclosure = useRef<HTMLDetailsElement>(null);
  const review = assessment.kind === "review";
  const working = assessment.task?.status === "queued" || assessment.task?.status === "running";
  const relatedPlans = plans.filter((plan) => plan.assessmentId === assessment.id);
  const related = relatedPlans[0];
  const source = plans.find((plan) => plan.id === assessment.sourcePlanId);
  const previous = assessments.find((record) => record.id === assessment.comparisonId);
  const locked = Boolean(assessment.publication || relatedPlans.some((plan) => plan.status === "published"));
  const writable = editable && !locked;
  const disabled = !writable || working || Boolean(busy);
  const endpoint = "/api/assessments/" + assessment.id;
  const reviewInputChanged = data.feedback !== assessment.data.feedback
    || data.expectedAt !== assessment.data.expectedAt
    || data.consent !== assessment.data.consent;
  const storedPhotos = photoViews.flatMap((view) => {
    const photo = recentPhoto(assessment, view);
    return photo ? [photo] : [];
  });
  const progress = assessmentIntakeProgress(assessment.kind, data, storedPhotos);

  useEffect(() => {
    const disclosure = intakeDisclosure.current;
    if (window.location.hash === "#assessment-materials" && disclosure) {
      disclosure.open = true;
      disclosure.scrollIntoView({ block: "start" });
    }
  }, [assessment.id]);

  function openPhotoEvidence() {
    if (intakeDisclosure.current) intakeDisclosure.current.open = true;
  }

  function update<K extends keyof AssessmentInput>(field: K, value: AssessmentInput[K]) {
    setData((previous) => ({ ...previous, [field]: value }));
    setNotice("");
  }

  function reset() {
    setData(review ? { ...assessment.data, feedback: "", expectedAt: null, consent: false } : { ...blankAssessment });
    setSide(recentPhoto(assessment, "side")?.side ?? "");
    setError("");
    setNotice("已清空表单，已保存的照片仍可使用。");
  }

  async function save(generate: boolean) {
    if (generate && !progress.ready) {
      if (progress.missingMeasurements.length) {
        return setError(`请填写${progress.missingMeasurements.map((name) => intakeMeasurementLabels[name]).join("、")}。`);
      }
      if (progress.needsGoal) {
        setError("请选至少一个训练目标。");
        document.querySelector<HTMLButtonElement>("#assessment-goals button")?.focus();
        return;
      }
      if (progress.needsConsent) return setError("请确认学生已同意照片用于 AI 评估。");
      const [missing] = progress.missingViews;
      if (missing) {
        setError("请上传" + photoLabels[missing] + "照片。");
        document.querySelector<HTMLInputElement>("#photo-" + missing + " input")?.focus();
        return;
      }
    }
    const shouldSaveInput = !review || !generate || reviewInputChanged;
    const validation = shouldSaveInput ? assessmentInputSchema.safeParse(data) : null;
    if (validation?.success === false) {
      const issue = validation.error.issues[0];
      const names: Partial<Record<keyof AssessmentInput, string>> = {
        age: "年龄", heightCm: "身高", weightKg: "体重", waistCm: "腰围", goals: "训练目标",
        dietNotes: "饮食记录", sleepNotes: "睡眠与作息记录",
        feedback: "阶段反馈", expectedAt: "预计复测日期",
      };
      setError("请检查" + (names[issue.path[0] as keyof AssessmentInput] ?? "录入资料") + "。");
      return;
    }
    setBusy(generate ? "generate" : "save");
    setError("");
    setNotice("");
    try {
      if (validation) await send(endpoint, "PATCH", validation.data);
      if (generate) await send(endpoint + "/generate", "POST", { requestId: crypto.randomUUID() });
      await reload();
      setNotice(generate ? "评估任务已提交。" : "资料已保存。");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(undefined);
    }
  }

  async function upload(view: PhotoView, file: File) {
    if (view === "side" && !side) {
      setError("上传侧面照片前，请选择所拍侧别。");
      return;
    }
    setBusy(view);
    setError("");
    setNotice("");
    const form = new FormData();
    form.append("file", file);
    form.append("view", view);
    if (view === "side") form.append("side", side);
    try {
      await request(endpoint + "/photos", { method: "POST", body: form });
      await reload();
      setNotice(photoLabels[view] + "照片已上传。");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(undefined);
    }
  }

  const comparison = review && storedPhotos.length > 0 && <ComparePhotos assessment={assessment} previous={previous} />;
  const intake = (
    <AssessmentIntake
      standalone={standalone}
      studentName={studentName}
      studentId={studentId}
      assessment={assessment}
      previous={previous}
      data={data}
      photos={storedPhotos}
      progress={progress}
      side={side}
      setSide={setSide}
      update={update}
      save={save}
      upload={upload}
      reset={reset}
      writable={writable}
      disabled={disabled}
      working={working}
      busy={busy}
      error={error}
      notice={notice}
      reviewInputChanged={reviewInputChanged}
    >
      {standalone && comparison}
    </AssessmentIntake>
  );

  if (standalone) return intake;

  return (
    <div className={findingsStyles.workspace}>
      <div className={findingsStyles.recordHeading}>
        <div>
          <h2>{review ? "阶段复测" : "初评"}</h2>
          <span className={findingsStyles.recordDate}><DateText value={assessment.createdAt} /></span>
          {working && <Status tone="warm">{assessment.task?.status === "queued" ? "等待分析" : "正在分析"}</Status>}
          {!working && assessment.result && <Status tone="green">已有评估结果</Status>}
          {assessment.task?.status === "failed" && <Status tone="warm">分析失败</Status>}
        </div>
        {source && <Button kind="plain" onClick={() => onOpenPlan(source.id)}>查看本阶段计划 <ArrowRight size={16} aria-hidden="true" /></Button>}
      </div>
      {assessment.result ? (
        <>
          <AssessmentFindings
            result={assessment.result}
            review={review}
            plan={related}
            evidence={review ? [] : storedPhotos}
            onOpenPlan={onOpenPlan}
            onOpenPhotoEvidence={openPhotoEvidence}
          />
          {comparison}
          <details id="assessment-materials" ref={intakeDisclosure} className={findingsStyles.disclosure}>
            <summary>
              {review ? "查看本次资料和原始照片" : "查看身体资料和原始照片"}
              <ChevronDown size={17} aria-hidden="true" />
            </summary>
            <div className="mt-3">{intake}</div>
          </details>
        </>
      ) : (
        <>
          {intake}
          {comparison}
        </>
      )}
      {assessment.result && editable && <PublicationPanel key={assessment.id} assessment={{ ...assessment, result: assessment.result }} reload={reload} />}
      {assessment.publication && <Comments comments={comments} targetType="assessment" targetId={assessment.id} studentId={studentId} editable={editable} reload={reload} />}
    </div>
  );
}

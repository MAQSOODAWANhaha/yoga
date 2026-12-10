"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, Camera, Check, CircleCheck, Clock, Lightbulb, ShieldCheck, Sparkles, UserRound } from "lucide-react";
import { cloneElement, useEffect, useId, useRef, type FormEvent, type ReactElement, type ReactNode } from "react";
import type { assessmentIntakeProgress } from "@/lib/assessment-intake";
import { assessmentMeasurementBounds as bounds, bodyReportMetrics } from "@/lib/assessment-metrics";
import { photoLabels, photoViews, type Assessment, type AssessmentInput, type Photo, type PhotoView } from "@/lib/contracts";
import { Goals } from "./goals";
import { DateText, Feedback } from "./ui";
import styles from "./assessment-intake.module.css";

const noteFields = [
  ["experience", "训练经验"], ["discomfort", "当前不适"], ["history", "既往伤病或手术"],
  ["professionalAdvice", "专业评估建议"], ["restrictions", "训练限制"], ["precautions", "注意事项"],
] as const;

const symptomChoices = [
  { field: "history", label: "无关节损伤史" },
  { field: "discomfort", label: "久站腰酸" },
  { field: "discomfort", label: "膝盖内侧易累" },
  { field: "discomfort", label: "肩颈紧绷" },
] as const;

const photoGuide = { front: "肩线 · 骨盆 · 膝力线", back: "脊柱 · 肩胛 · 足跟", side: "头前伸 · 骨盆倾角" };
const genderOptions = [{ value: "female", label: "女性" }, { value: "male", label: "男性" }] as const;

type UpdateInput = <K extends keyof AssessmentInput>(key: K, value: AssessmentInput[K]) => void;
type Side = NonNullable<Photo["side"]> | "";
type Operation = "save" | "generate" | PhotoView;

const numeric = (value: string) => value === "" ? null : Number(value);

function Field({ label, children }: { label: string; children: ReactElement<{ id?: string }> }) {
  const generatedId = useId();
  const id = children.props.id ?? generatedId;
  return <div className={styles.field}><label htmlFor={id}>{label}</label>{cloneElement(children, { id })}</div>;
}

function BmiPreview({ age, heightCm, weightKg }: Pick<AssessmentInput, "age" | "heightCm" | "weightKg">) {
  const { bmi } = bodyReportMetrics({ age, heightCm, weightKg });
  const labels = { underweight: "偏轻", normal: "正常", overweight: "超重", obesity: "肥胖范围" };
  return (
    <div className={styles.bmi} aria-label="实时测算 BMI 指数">
      <div className={styles.bmiReading}>
        <span><span className={styles.desktopOnly}>实时测算 </span>BMI<span className={styles.desktopOnly}> 指数</span></span>
        <div>
          <output aria-label="BMI">{bmi?.value.toFixed(1) ?? "—"}</output>
          {bmi !== null && <span className={styles.desktopOnly}>健康参考 &lt; 24.0</span>}
        </div>
      </div>
      {bmi && <span className={styles.bmiBadge} data-level={bmi.category}>{labels[bmi.category]}</span>}
      {bmi === null && <span className={styles.bmiHint}>{age && age < 18 ? "成人参考不适用" : "填入成人身高体重后计算"}</span>}
    </div>
  );
}

function BodyFields({
  data, update, studentName, editableName, onNameChange, phone, onPhoneChange,
}: {
  data: AssessmentInput;
  update: UpdateInput;
  studentName: string;
  editableName?: boolean;
  onNameChange?: (name: string) => void;
  phone?: string;
  onPhoneChange?: (phone: string) => void;
}) {
  function toggleNote(field: "history" | "discomfort", label: string) {
    const notes = data[field].split("；").filter((note) => note.trim().length > 0);
    const next = notes.includes(label) ? notes.filter((note) => note !== label) : [...notes, label];
    const value = next.join("；");
    if (value.length <= 1600) update(field, value);
  }

  return (
    <>
      <div className={styles.basics}>
        <Field label="会员姓名">
          {editableName ? (
            <input
              required
              maxLength={100}
              value={studentName}
              placeholder="请输入姓名或称呼"
              onChange={(event) => onNameChange?.(event.target.value)}
            />
          ) : (
            <input value={studentName} readOnly />
          )}
        </Field>
        <Field label="年龄（岁）">
          <input required type="number" {...bounds.age} step={1} inputMode="numeric" value={data.age ?? ""} onChange={(event) => update("age", numeric(event.target.value))} />
        </Field>
        {editableName && (
          <div className={styles.fullRow}>
            <Field label="联系手机号（选填）">
              <input
                type="tel"
                autoComplete="tel"
                maxLength={24}
                value={phone ?? ""}
                placeholder="用于档案搜索与核对，列表中脱敏显示"
                onChange={(event) => onPhoneChange?.(event.target.value)}
              />
            </Field>
          </div>
        )}
        <fieldset className={styles.gender}>
          <legend>性别</legend>
          {data.gender && <button type="button" className={styles.clearGender} aria-label="清除性别" onClick={() => update("gender", null)}>清除</button>}
          <div>
            {genderOptions.map(({ value, label }) => (
              <label key={value}>
                <input type="radio" name="intake-gender" value={value} checked={data.gender === value} onChange={() => update("gender", value)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="身高（cm）">
          <input required type="number" {...bounds.heightCm} step="any" inputMode="decimal" value={data.heightCm ?? ""} onChange={(event) => update("heightCm", numeric(event.target.value))} />
        </Field>
        <Field label="体重（kg）">
          <input required type="number" {...bounds.weightKg} step="any" inputMode="decimal" value={data.weightKg ?? ""} onChange={(event) => update("weightKg", numeric(event.target.value))} />
        </Field>
      </div>
      <BmiPreview age={data.age} heightCm={data.heightCm} weightKg={data.weightKg} />
      <fieldset className={styles.symptoms}>
        <legend>
          <span className={styles.desktopOnly}>近期身体不适或伤病史（可多选）</span>
          <span className={styles.mobileOnly}>伤病史与日常不适</span>
        </legend>
        <div>
          {symptomChoices.map(({ field, label }) => (
            <label key={label}>
              <input type="checkbox" checked={data[field].split("；").includes(label)} onChange={() => toggleNote(field, label)} />
              <Check size={14} aria-hidden="true" />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="评估备注与训练诉求">
        <textarea rows={2} maxLength={1600} value={data.feedback} placeholder="例如希望改善的体态、练习安排或学生反馈" onChange={(event) => update("feedback", event.target.value)} />
      </Field>
    </>
  );
}

function MoreBodyDetails({ data, update, dateField }: { data: AssessmentInput; update: UpdateInput; dateField: ReactNode }) {
  return (
    <details className={styles.disclosure} open={data.goals.includes("康复理疗") || undefined}>
      <summary>训练背景、身体数据与作息</summary>
      <div className={styles.additional}>
        <Field label="腰围（cm，可选）">
          <input type="number" {...bounds.waistCm} step="any" inputMode="decimal" value={data.waistCm ?? ""} onChange={(event) => update("waistCm", event.target.value ? Number(event.target.value) : null)} />
        </Field>
        {dateField}
        {noteFields.map(([key, label]) => (
          <Field key={key} label={label}>
            <textarea value={data[key]} onChange={(event) => update(key, event.target.value)} rows={2} maxLength={1600} placeholder="无" />
          </Field>
        ))}
        <Field label="饮食记录"><textarea value={data.dietNotes ?? ""} onChange={(event) => update("dietNotes", event.target.value)} rows={2} maxLength={1600} placeholder="常见三餐、饮食偏好或限制" /></Field>
        <Field label="睡眠与作息记录"><textarea value={data.sleepNotes ?? ""} onChange={(event) => update("sleepNotes", event.target.value)} rows={2} maxLength={1600} placeholder="起床时间、睡眠时长或课后恢复" /></Field>
      </div>
    </details>
  );
}

function PhotoSlot({ view, photo, previewUrl, ready, disabled, uploading, upload, sideControl }: {
  view: PhotoView;
  photo?: Photo;
  previewUrl?: string;
  ready: boolean;
  disabled: boolean;
  uploading: boolean;
  upload: (view: PhotoView, file: File) => void;
  sideControl?: ReactNode;
}) {
  const label = photoLabels[view];
  const fileId = useId();
  const src = previewUrl || (photo ? "/api/photos/" + photo.id : undefined);

  return (
    <div id={"photo-" + view} tabIndex={-1} className={styles.photoSlot}>
      <div className={styles.photoTitle}>
        <strong>{label}<span className={styles.desktopOnly}>照</span></strong>
        <span className={styles.readyText} data-ready={ready || undefined}>
          {ready && <CircleCheck size={14} aria-hidden="true" />}
          {uploading ? "上传中…" : ready ? "已就绪" : src ? "待确认侧别" : "待上传"}
        </span>
      </div>
      <div className={styles.photoTile}>
        <label htmlFor={fileId} className={styles.photoMedia}>
          {src ? (
            <>
              {previewUrl ? (
                // Local file object URL preview before upload.
                // eslint-disable-next-line @next/next/no-img-element
                <img className={styles.photoImage} src={src} alt={label + "照片"} />
              ) : (
                <Image fill unoptimized loading="eager" sizes="(min-width: 1024px) 220px, (min-width: 640px) 180px, 115px" className={styles.photoImage} src={src} alt={label + "照片"} />
              )}
              <span aria-hidden="true" className={styles.centerLine} />
              {ready && <span aria-hidden="true" className={styles.readyMark}><Check size={14} /></span>}
            </>
          ) : (
            <span className={styles.photoEmpty}><Camera size={22} aria-hidden="true" />选择照片</span>
          )}
          <input
            id={fileId}
            className={styles.fileInput}
            type="file"
            aria-label={"上传" + label + "照片"}
            accept="image/jpeg,image/png,image/webp"
            disabled={disabled}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) upload(view, file);
              event.currentTarget.value = "";
            }}
          />
        </label>
        <div className={styles.photoCaption}>
          {sideControl ?? <span>{photoGuide[view]}</span>}
          <label htmlFor={fileId} className={styles.photoTrigger}>
            {src ? "重拍" : "上传"}
          </label>
        </div>
      </div>
      {photo?.side && !sideControl && <span className={styles.savedSide}>{photo.side === "left" ? "照片左侧" : "照片右侧"}</span>}
    </div>
  );
}

/**
 * 录入步骤条（精修版）：按真实录入状态显示三步完成情况，点击平滑滚动到对应区域。
 * 只做导航与提示，提交校验仍由表单和后端完成。
 */
function IntakeSteps({ review, progress, consent }: {
  review: boolean;
  progress: ReturnType<typeof assessmentIntakeProgress>;
  consent: boolean;
}) {
  const bodyMissing = progress.missingMeasurements.length + (progress.needsGoal ? 1 : 0);
  const photosDone = progress.missingViews.length === 0;
  const steps = [
    { target: "intake-step-body", label: review ? "复测资料" : "身体数据", done: bodyMissing === 0, hint: bodyMissing ? `待补 ${bodyMissing} 项` : review ? "可选填写" : "已完成" },
    { target: "intake-step-photos", label: "体态照片", done: photosDone, hint: `${progress.uploadedCount}/3 已上传` },
    { target: "intake-step-confirm", label: "确认分析", done: consent && progress.ready, hint: !consent ? "待确认照片授权" : progress.ready ? "可开始分析" : "待补全前两步" },
  ];
  const current = steps.findIndex((step) => !step.done);

  function go(id: string) {
    const element = document.getElementById(id);
    if (!element) return;
    element.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }

  return (
    <ol className={styles.steps} aria-label="录入步骤">
      {steps.map((step, index) => (
        <li key={step.target}>
          <button
            type="button"
            className={styles.stepItem}
            data-state={step.done ? "done" : index === current ? "current" : undefined}
            aria-current={index === current ? "step" : undefined}
            onClick={() => go(step.target)}
          >
            <span className={styles.stepIndex} aria-hidden="true">{step.done ? <Check size={14} /> : index + 1}</span>
            <span className={styles.stepText}>
              <strong>{step.label}</strong>
              <span>{step.hint}</span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

export function AssessmentIntake({
  studentName, editableName = false, onNameChange, phone, onPhoneChange, studentId,
  backToReport, assessment, previous, data, photos, localPreviews, progress, side, setSide,
  update, save, upload, reset, disabled, working, busy, error, notice, reviewInputChanged, children,
}: {
  studentName: string;
  editableName?: boolean;
  onNameChange?: (name: string) => void;
  phone?: string;
  onPhoneChange?: (phone: string) => void;
  studentId?: string;
  backToReport: boolean;
  assessment: Pick<Assessment, "id" | "kind" | "result" | "task">;
  previous?: Assessment;
  data: AssessmentInput;
  photos: Photo[];
  localPreviews?: Partial<Record<PhotoView, string>>;
  progress: ReturnType<typeof assessmentIntakeProgress>;
  side: Side;
  setSide: (side: Side) => void;
  update: UpdateInput;
  save: (generate: boolean) => void;
  upload: (view: PhotoView, file: File) => void;
  reset: () => void;
  disabled: boolean;
  working: boolean;
  busy?: Operation;
  error: string;
  notice: string;
  reviewInputChanged: boolean;
  children?: ReactNode;
}) {
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const review = assessment.kind === "review";
  const done = progress.missingViews.length === 0;
  const photoHeading = review ? "本次三视角照片上传" : "三视角体态照片上传";
  const backHref = backToReport && studentId ? `/workspace/students/${studentId}/preview?assessment=${assessment.id}` : "/workspace";
  const backLabel = backToReport ? "返回评估报告" : "返回档案列表";
  const title = review ? "阶段复测录入" : backToReport ? "编辑会员体态评估" : "新建会员体态评估";
  const generateLabel = working
    ? assessment.task?.status === "queued" ? "等待分析" : "正在分析…"
    : busy === "generate" ? "正在提交…" : assessment.result || assessment.task?.status === "failed"
      ? "重新分析" : review ? "生成复测与计划" : "开始AI体态分析";
  const dateField = (
    <Field label={review ? "下一阶段预计复测日期" : "预计复测日期"}>
      <input type="date" value={data.expectedAt ?? ""} onChange={(event) => update("expectedAt", event.target.value || null)} />
    </Field>
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const operation = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("data-operation");
    save(operation === "generate");
  }

  const form = (
    <form className={styles.form} onSubmit={submit} onReset={(event) => { event.preventDefault(); reset(); }}>
      <section id="intake-step-body" aria-labelledby="intake-body-title" className={styles.card}>
        <div className={styles.cardHeader}>
          <div><UserRound size={20} aria-hidden="true" /><h2 id="intake-body-title">{review ? "复测资料" : "会员身体信息"}</h2></div>
          <span className={styles.step}><span className={styles.desktopOnly}>第 1 步</span><span className={styles.mobileOnly}>1/2</span></span>
        </div>
        <fieldset className={styles.fields} disabled={disabled}>
          {review ? (
            <>
              {previous && <p className={styles.reviewHelp}>本次照片将与 <DateText value={previous.createdAt} /> 的{previous.kind === "initial" ? "初评" : "阶段复测"}照片逐视角对比。</p>}
              <Field label="阶段反馈"><textarea rows={3} maxLength={1600} value={data.feedback} onChange={(event) => update("feedback", event.target.value)} placeholder="例如练习感受或新出现的不适" /></Field>
              <div className={styles.reviewMeasures}>
                <p>本次重新测量（选填，填写后报告可与上次记录对比）</p>
                <div className={styles.basics}>
                  <Field label="本次体重（kg）">
                    <input type="number" {...bounds.weightKg} step="any" inputMode="decimal" value={data.reviewWeightKg ?? ""} onChange={(event) => update("reviewWeightKg", numeric(event.target.value))} />
                  </Field>
                  <Field label="本次腰围（cm）">
                    <input type="number" {...bounds.waistCm} step="any" inputMode="decimal" value={data.reviewWaistCm ?? ""} onChange={(event) => update("reviewWaistCm", numeric(event.target.value))} />
                  </Field>
                </div>
                {data.reviewWeightKg != null && <BmiPreview age={data.age} heightCm={data.heightCm} weightKg={data.reviewWeightKg} />}
              </div>
              {dateField}
            </>
          ) : (
            <>
              <BodyFields
                data={data}
                update={update}
                studentName={studentName}
                editableName={editableName}
                onNameChange={onNameChange}
                phone={phone}
                onPhoneChange={onPhoneChange}
              />
              <div id="assessment-goals" className={styles.goals}>
                <Goals value={data.goals} onChange={(goals) => update("goals", goals)} />
              </div>
              <MoreBodyDetails data={data} update={update} dateField={dateField} />
            </>
          )}
        </fieldset>
      </section>

      <section id="intake-step-photos" aria-label={photoHeading} className={styles.card}>
        <div className={styles.cardHeader}>
          <div>
            <Camera size={20} aria-hidden="true" />
            <h2><span className={styles.desktopOnly}>{photoHeading}</span><span className={styles.mobileOnly}>{review ? "上传本次照片" : "上传三视角照片"}</span></h2>
          </div>
          <span className={styles.step} data-done={done || undefined} role="status">
            <span className={styles.desktopOnly}>第 2 步 · 已上传 {progress.uploadedCount}/3</span>
            <span className={styles.mobileOnly}>{progress.uploadedCount}/3 已上传</span>
          </span>
        </div>
        <div className={styles.photoInstructions}>
          <Lightbulb size={21} aria-hidden="true" />
          <p>{review ? "沿用上次的机位、距离和侧别，保持自然站立，确保全身入框。" : <>
            <span className={styles.desktopOnly}>拍摄规范：请会员赤脚自然站立，着贴身瑜伽服，全身完整入镜，镜头与骨盆高度持平。</span>
            <span className={styles.mobileOnly}>请赤脚自然直立，保证正面、背面、侧面全身完整入镜。</span>
          </>}</p>
        </div>
        <div className={styles.photos}>{photoViews.map((view) => {
          const photo = photos.find((item) => item.view === view);
          const previewUrl = localPreviews?.[view];
          const hasPhoto = Boolean(photo || previewUrl);
          const ready = hasPhoto && (view !== "side" || Boolean(side || photo?.side));
          return (
            <PhotoSlot
              key={view}
              view={view}
              photo={photo}
              previewUrl={previewUrl}
              ready={ready}
              disabled={disabled}
              uploading={busy === view}
              upload={upload}
              sideControl={view === "side" ? (
                <div className={styles.sideInline}>
                  <label htmlFor="assessment-side" className={styles.sideLabel}>所拍侧别</label>
                  <select id="assessment-side" aria-label="所拍侧别" value={side} disabled={disabled} onChange={(event) => setSide(event.target.value as Side)}>
                    <option value="">请选择侧别</option>
                    <option value="left">左侧</option>
                    <option value="right">右侧</option>
                  </select>
                </div>
              ) : undefined}
            />
          );
        })}</div>
        <footer id="intake-step-confirm" className={styles.actions}>
          <div className={styles.confirmation}>
            <label className={styles.consent}>
              <input required type="checkbox" checked={data.consent} disabled={disabled} onChange={(event) => update("consent", event.target.checked)} />
              学生已同意使用照片进行 AI 评估
            </label>
            <p><ShieldCheck size={16} aria-hidden="true" />照片仅用于本次体态生物力学评估与私教方案定制</p>
          </div>
          {error && <div ref={feedback} className={styles.feedback}><Feedback message={error} /></div>}
          <Feedback message={notice} tone="success" />
          {assessment.task?.status === "failed" && <Feedback message={assessment.task.error ?? "模型分析失败，请重试。"} />}
          <div className={styles.buttons}>
            <button type="reset" className={styles.secondary} disabled={disabled}>清空重填</button>
            {(!review || reviewInputChanged) && (
              <button className={styles.secondary} type="submit" formNoValidate disabled={disabled}>
                {busy === "save" ? "正在保存…" : review ? "保存补充信息" : "保存资料"}
              </button>
            )}
            <div className={styles.submitBar}>
              <button className={styles.primary} type="submit" data-operation="generate" disabled={disabled}>
                <Sparkles size={16} aria-hidden="true" />{generateLabel}
              </button>
            </div>
          </div>
        </footer>
      </section>
    </form>
  );

  const mobileLabel = review ? "对比评估录入" : backToReport ? "编辑体态评估" : "新建会员评估";

  return (
    <div className={styles.intake}>
      <header className={styles.top}>
        <div className={styles.topInner}>
          <Link href={backHref} className={styles.back} aria-label={backLabel}><ArrowLeft size={16} aria-hidden="true" /></Link>
          <div className={styles.mobileBrand}><h1>{review ? "阶段复测" : "体态评估"}</h1><span>{mobileLabel}</span></div>
        </div>
      </header>
      <main className={styles.main}>
        <div className={styles.intro}>
          <div>
            <h1>{title}</h1>
            <p>{review ? "上传本次同视角站姿照片，比较评估变化并生成下一阶段训练建议。" : "直接在此录入会员基础身体数据并上传正面、背面、侧面站姿照片，系统将自动生成体态链路分析与分阶段训练方案。"}</p>
          </div>
          <div className={styles.etaBadge}><Clock size={16} aria-hidden="true" /><span>预计分析耗时：约 15 秒</span></div>
        </div>
        <IntakeSteps review={review} progress={progress} consent={data.consent} />
        {form}
        {children}
      </main>
    </div>
  );
}

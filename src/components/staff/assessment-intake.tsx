"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, Camera, Check, CircleCheck, Lightbulb, ShieldCheck, Sparkles, UserRound } from "lucide-react";
import { cloneElement, useEffect, useId, useRef, type FormEvent, type ReactElement, type ReactNode } from "react";
import type { assessmentIntakeProgress } from "@/lib/assessment-intake";
import { assessmentMeasurementBounds as bounds, bodyReportMetrics } from "@/lib/assessment-metrics";
import { photoLabels, photoViews, type Assessment, type AssessmentInput, type Photo, type PhotoView } from "@/lib/contracts";
import { useStaffAccount } from "./account";
import { Goals } from "./goals";
import { StudioWorkspaceBar } from "./studio-workspace-bar";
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

function Field({ label, children }: { label: string; children: ReactElement<{ id?: string }> }) {
  const generatedId = useId();
  const id = children.props.id ?? generatedId;
  return <div className={styles.field}><label htmlFor={id}>{label}</label>{cloneElement(children, { id })}</div>;
}

function BmiPreview({ age, heightCm, weightKg }: Pick<AssessmentInput, "age" | "heightCm" | "weightKg">) {
  const { bmi } = bodyReportMetrics({ age, heightCm, weightKg });
  const labels = { underweight: "偏轻", normal: "参考范围", overweight: "超重", obesity: "肥胖范围" };
  return (
    <div className={styles.bmi} aria-label="实时测算 BMI 指数">
      <div className={styles.bmiReading}>
        <span><span className={styles.desktopOnly}>实时测算 </span>BMI<span className={styles.desktopOnly}> 指数</span></span>
        <div>
          <output aria-label="BMI">{bmi?.value.toFixed(1) ?? "—"}</output>
          {bmi !== null && <span className={styles.desktopOnly}>成人参考 18.5–23.9</span>}
        </div>
      </div>
      {bmi && <span className={styles.bmiBadge} data-level={bmi.category}>{labels[bmi.category]}</span>}
      {bmi === null && <span className={styles.bmiHint}>{age && age < 18 ? "成人参考不适用" : "填入成人身高体重后计算"}</span>}
    </div>
  );
}

function BodyFields({ data, update, studentName }: { data: AssessmentInput; update: UpdateInput; studentName: string }) {
  const numeric = (value: string) => value === "" ? null : Number(value);

  function toggleNote(field: "history" | "discomfort", label: string) {
    const notes = data[field].split("；").filter((note) => note.trim().length > 0);
    const next = notes.includes(label) ? notes.filter((note) => note !== label) : [...notes, label];
    const value = next.join("；");
    if (value.length <= 1600) update(field, value);
  }

  return (
    <>
      <div className={styles.basics}>
        <Field label="会员姓名"><input value={studentName} readOnly /></Field>
        <Field label="年龄（岁）">
          <input required type="number" {...bounds.age} step={1} inputMode="numeric" value={data.age ?? ""} onChange={(event) => update("age", numeric(event.target.value))} />
        </Field>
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
        <legend>近期身体不适或伤病史（可多选）</legend>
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

function PhotoSlot({ view, photo, ready, writable, disabled, uploading, upload }: {
  view: PhotoView;
  photo?: Photo;
  ready: boolean;
  writable: boolean;
  disabled: boolean;
  uploading: boolean;
  upload: (view: PhotoView, file: File) => void;
}) {
  const label = photoLabels[view];
  return (
    <div id={"photo-" + view} tabIndex={-1} className={styles.photoSlot}>
      <div className={styles.photoTitle}>
        <strong>{label}<span className={styles.desktopOnly}>照</span></strong>
        <span className={styles.readyText} data-ready={ready || undefined}>
          {ready && <CircleCheck size={14} aria-hidden="true" />}
          {uploading ? "上传中…" : ready ? "已就绪" : photo ? "待确认侧别" : "待上传"}
        </span>
      </div>
      <label className={styles.photoTile}>
        <span className={styles.photoMedia}>
          {photo ? (
            <>
              <Image fill unoptimized loading="eager" sizes="(min-width: 1024px) 220px, (min-width: 640px) 180px, 115px" className={styles.photoImage} src={"/api/photos/" + photo.id} alt={label + "照片"} />
              <span aria-hidden="true" className={styles.centerLine} />
              {ready && <span aria-hidden="true" className={styles.readyMark}><Check size={14} /></span>}
            </>
          ) : (
            <span className={styles.photoEmpty}><Camera size={22} aria-hidden="true" />{writable ? "选择照片" : "暂无照片"}</span>
          )}
        </span>
        {writable && <input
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
        />}
        <span className={styles.photoCaption}>
          <span>{photoGuide[view]}</span>
          {writable && <strong>{photo ? "重拍" : "上传"}</strong>}
        </span>
      </label>
      {photo?.side && <span className={styles.savedSide}>{photo.side === "left" ? "照片左侧" : "照片右侧"}</span>}
    </div>
  );
}

export function AssessmentIntake({
  standalone, studentName, studentId, assessment, previous, data, photos, progress, side, setSide,
  update, save, upload, reset, writable, disabled, working, busy, error, notice, reviewInputChanged, children,
}: {
  standalone: boolean;
  studentName: string;
  studentId: string;
  assessment: Assessment;
  previous?: Assessment;
  data: AssessmentInput;
  photos: Photo[];
  progress: ReturnType<typeof assessmentIntakeProgress>;
  side: Side;
  setSide: (side: Side) => void;
  update: UpdateInput;
  save: (generate: boolean) => void;
  upload: (view: PhotoView, file: File) => void;
  reset: () => void;
  writable: boolean;
  disabled: boolean;
  working: boolean;
  busy?: Operation;
  error: string;
  notice: string;
  reviewInputChanged: boolean;
  children?: ReactNode;
}) {
  const feedback = useRef<HTMLDivElement>(null);
  const account = useStaffAccount();
  useEffect(() => {
    if (error) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const review = assessment.kind === "review";
  const done = progress.missingViews.length === 0;
  const photoHeading = review ? "本次三视角照片上传" : "三视角体态照片上传";
  const detailLink = `/workspace/students/${studentId}`;
  const title = review ? "阶段复测录入" : "新建会员体态评估";
  const generateLabel = working
    ? assessment.task?.status === "queued" ? "等待分析" : "正在分析…"
    : busy === "generate" ? "正在提交…" : assessment.task?.status === "failed"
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
      <section aria-labelledby="intake-body-title" className={styles.card}>
        <div className={styles.cardHeader}>
          <div><UserRound size={20} aria-hidden="true" /><h2 id="intake-body-title">{review ? "复测资料" : "会员身体信息"}</h2></div>
          <span className={styles.step}><span className={styles.desktopOnly}>第 1 步</span><span className={styles.mobileOnly}>1/2</span></span>
        </div>
        <fieldset className={styles.fields} disabled={disabled}>
          {review ? (
            <>
              {previous && <p className={styles.reviewHelp}>本次照片将与 <DateText value={previous.createdAt} /> 的{previous.kind === "initial" ? "初评" : "阶段复测"}照片逐视角对比。</p>}
              <Field label="阶段反馈"><textarea rows={3} maxLength={1600} value={data.feedback} onChange={(event) => update("feedback", event.target.value)} placeholder="例如练习感受或新出现的不适" /></Field>
              {dateField}
            </>
          ) : (
            <>
              <BodyFields data={data} update={update} studentName={studentName} />
              <div id="assessment-goals" className={styles.goals}>
                <Goals value={data.goals} onChange={(goals) => update("goals", goals)} disabled={!writable} />
              </div>
              <MoreBodyDetails data={data} update={update} dateField={dateField} />
            </>
          )}
        </fieldset>
      </section>

      <section aria-label={photoHeading} className={styles.card}>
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
            <span className={styles.desktopOnly}>拍摄规范：请会员赤脚自然站立，着贴身瑜伽服，全身完整入镜，镜头保持水平。</span>
            <span className={styles.mobileOnly}>请赤脚自然直立，保证正面、背面、侧面全身完整入镜。</span>
          </>}</p>
        </div>
        <div className={styles.photos}>{photoViews.map((view) => (
          <PhotoSlot key={view} view={view} photo={photos.find((photo) => photo.view === view)} ready={!progress.missingViews.includes(view)} writable={writable} disabled={disabled} uploading={busy === view} upload={upload} />
        ))}</div>
        {writable && <div className={styles.side}>
          <Field label="所拍侧别">
            <select id="assessment-side" value={side} disabled={disabled} onChange={(event) => setSide(event.target.value as Side)}>
              <option value="">请选择</option>
              <option value="left">左侧</option>
              <option value="right">右侧</option>
            </select>
          </Field>
        </div>}
        <footer className={styles.actions}>
          <div className={styles.confirmation}>
            <label className={styles.consent}>
              <input required type="checkbox" checked={data.consent} disabled={disabled} onChange={(event) => update("consent", event.target.checked)} />
              学生已同意使用照片进行 AI 评估
            </label>
            <p><ShieldCheck size={16} aria-hidden="true" />照片用于体态评估和训练方案制定</p>
          </div>
          {error && <div ref={feedback} className={styles.feedback}><Feedback message={error} /></div>}
          <Feedback message={notice} tone="success" />
          {assessment.task?.status === "failed" && <Feedback message={assessment.task.error ?? "模型分析失败，请重试。"} />}
          {writable && <div className={styles.buttons}>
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
          </div>}
        </footer>
      </section>
    </form>
  );

  if (!standalone) return <div className={styles.intake}>{form}</div>;

  return (
    <div className={styles.intake} data-standalone>
      <StudioWorkspaceBar account={account} current="assessment" dossier={detailLink}
        action={<Link href="/workspace"><ArrowLeft size={16} aria-hidden="true" />返回档案列表</Link>} />
      <header className={styles.top}>
        <div className={styles.topInner}>
          <Link href={detailLink} className={styles.back} aria-label="返回后台"><ArrowLeft size={16} aria-hidden="true" /></Link>
          <div className={styles.mobileBrand}><h1>{review ? "阶段复测" : "新建体态评估"}</h1><span>禅逸瑜伽评估中心</span></div>
        </div>
      </header>
      <main className={styles.main}>
        <div className={styles.intro}>
          <h1>{title}</h1>
          <p>{review ? "上传本次同视角站姿照片，比较评估变化并生成下一阶段训练建议。" : "录入会员基础身体数据并上传正面、背面、侧面站姿照片，系统将生成体态分析与阶段训练建议。"}</p>
        </div>
        {form}
        {children}
      </main>
    </div>
  );
}

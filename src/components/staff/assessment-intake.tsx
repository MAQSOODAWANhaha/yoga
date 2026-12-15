"use client";

import Link from "next/link";
import { ArrowLeft, Camera, Check, CircleCheck, Clock, Lightbulb, ShieldCheck, Sparkles, UserRound } from "lucide-react";
import { cloneElement, useEffect, useId, useRef, type FormEvent, type ReactElement, type ReactNode } from "react";
import type { assessmentIntakeProgress } from "@/lib/assessment-intake";
import { assessmentMeasurementBounds as bounds, bodyReportMetrics } from "@/lib/assessment-metrics";
import { photoLabels, photoViews, type Assessment, type AssessmentInput, type CustomerStage, type Photo, type PhotoView } from "@/lib/contracts";
import { leadIntentLabels, leadIntents, leadSourceLabels, leadSources, type LeadIntent, type LeadSource } from "@/lib/leads";
import { Goals } from "./goals";
import { AppCheckbox, AppDatePicker, AppInput, AppRadioGroup, AppSelect, AppTextarea, Feedback, PhotoUploadField } from "./ui";
import styles from "./assessment-intake.module.css";
import { enterDelay } from "@/lib/motion";

/** 没有快捷选项的文字记录，放在「补充资料与注意事项」里 */
const noteFields = [
  ["professional_advice", "专业评估建议"], ["restrictions", "训练限制"], ["precautions", "注意事项"],
] as const;

type ChoiceField = "experience" | "discomfort" | "history" | "diet_notes" | "sleep_notes";

/**
 * 每组快捷选项写入一项文字记录，组内「其他补充」写选项没有覆盖的细节（如手术时间、具体部位），
 * 与选中的选项用「；」合并保存。选得越全，评估可用的上下文越多。
 */
const choiceGroups: { field: ChoiceField; title: string; mobileTitle?: string; noteLabel: string; placeholder: string; choices: string[] }[] = [
  { field: "history", title: "伤病史与手术", noteLabel: "既往伤病或手术", placeholder: "例如：2019 年左膝半月板手术，已恢复",
    choices: ["无关节损伤史", "腰椎间盘问题史", "膝关节手术史", "产后一年内"] },
  { field: "discomfort", title: "近期身体不适", noteLabel: "当前不适", placeholder: "例如：右肩抬手过头时紧",
    choices: ["久站腰酸", "久坐腰背僵硬", "肩颈紧绷", "膝盖内侧易累", "手腕撑地不适"] },
  { field: "experience", title: "运动经验与日常姿势", noteLabel: "训练经验", placeholder: "例如：练过 1 年流瑜伽，已停 3 个月",
    choices: ["零基础", "练过瑜伽", "练过普拉提", "每周运动 2 次以上", "久坐办公", "久站工作", "常低头看手机", "常背单肩包"] },
  { field: "diet_notes", title: "饮食习惯", noteLabel: "饮食记录", placeholder: "例如：不吃辣，乳糖不耐",
    choices: ["三餐规律", "常不吃早餐", "外卖为主", "爱吃甜食", "晚餐较晚", "素食"] },
  { field: "sleep_notes", title: "睡眠与恢复", noteLabel: "睡眠与作息记录", placeholder: "例如：23:30 睡，7:00 起",
    choices: ["睡 7 小时以上", "睡不足 6 小时", "入睡困难", "常熬夜", "晨起肩颈僵"] },
];

function splitNotes(value: string | undefined) {
  // 不去掉首尾空格，老师在「其他补充」中输入词间空格时不会被吞掉
  return (value ?? "").split("；").filter((note) => note.trim());
}

const photoGuide = { front: "肩线 · 骨盆 · 膝力线", back: "脊柱 · 肩胛 · 足跟", side: "头前伸 · 骨盆倾角" };
const genderOptions = [{ value: "female", label: "女性" }, { value: "male", label: "男性" }] as const;
const sideOptions = [
  { value: "", label: "侧别" },
  { value: "left", label: "左侧" },
  { value: "right", label: "右侧" },
] as const;

type UpdateInput = <K extends keyof AssessmentInput>(key: K, value: AssessmentInput[K]) => void;
type Side = NonNullable<Photo["side"]> | "";
type Operation = "save" | "generate" | PhotoView;

const numeric = (value: string) => value === "" ? null : Number(value);

function Field({ label, children }: { label: string; children: ReactElement<{ id?: string }> }) {
  const generatedId = useId();
  const id = children.props.id ?? generatedId;
  return <div className={styles.field}><label htmlFor={id}>{label}</label>{cloneElement(children, { id })}</div>;
}

function BmiPreview(metrics: Pick<AssessmentInput, "age" | "height_cm" | "weight_kg">) {
  const { age } = metrics;
  const { bmi } = bodyReportMetrics(metrics);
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
  function saveNotes(field: ChoiceField, chosen: string[], extra: string) {
    const value = [...chosen, extra].filter((note) => note.trim()).join("；");
    if (value.length <= 1600) update(field, value);
  }

  return (
    <>
      <div className={styles.basics}>
        <Field label="会员姓名">
          {editableName ? (
            <AppInput
              required
              maxLength={100}
              value={studentName}
              placeholder="请输入姓名或称呼"
              onChange={(event) => onNameChange?.(event.target.value)}
            />
          ) : (
            <AppInput value={studentName} readOnly />
          )}
        </Field>
        <Field label="年龄（岁）">
          <AppInput required type="number" {...bounds.age} step={1} inputMode="numeric" value={data.age ?? ""} onChange={(event) => update("age", numeric(event.target.value))} />
        </Field>
        {editableName && (
          <div className={styles.fullRow}>
            <Field label="联系手机号（选填）">
              <AppInput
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
        <div className={styles.gender}>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span id="intake-gender-label" className="text-xs font-medium text-ink">性别</span>
            {data.gender && (
              <button
                type="button"
                className="text-xs font-medium text-primary underline"
                aria-label="清除性别"
                onClick={() => update("gender", null)}
              >
                清除
              </button>
            )}
          </div>
          <AppRadioGroup
            ariaLabelledBy="intake-gender-label"
            value={data.gender ?? ""}
            onValueChange={(value) => update("gender", value as "female" | "male")}
            options={genderOptions}
            variant="card"
          />
        </div>
        <Field label="身高（cm）">
          <AppInput required type="number" {...bounds.height_cm} step="any" inputMode="decimal" value={data.height_cm ?? ""} onChange={(event) => update("height_cm", numeric(event.target.value))} />
        </Field>
        <Field label="体重（kg）">
          <AppInput required type="number" {...bounds.weight_kg} step="any" inputMode="decimal" value={data.weight_kg ?? ""} onChange={(event) => update("weight_kg", numeric(event.target.value))} />
        </Field>
      </div>
      <BmiPreview age={data.age} height_cm={data.height_cm} weight_kg={data.weight_kg} />
      {choiceGroups.map((group) => {
        const notes = splitNotes(data[group.field]);
        const chosen = group.choices.filter((choice) => notes.some((note) => note.trim() === choice));
        const extra = notes.filter((note) => !group.choices.includes(note.trim())).join("；");
        return (
          <fieldset key={group.field} className={styles.symptoms}>
            <legend>{group.title}（可多选）</legend>
            <div className="flex flex-wrap gap-2">
              {group.choices.map((label) => {
                const active = chosen.includes(label);
                return (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={active}
                    onClick={() => saveNotes(group.field, active ? chosen.filter((item) => item !== label) : [...chosen, label], extra)}
                    className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                      active
                        ? "border-primary bg-secondary-soft/70 text-on-secondary-soft"
                        : "border-[var(--field-border)] bg-white text-muted hover:bg-surface-muted"
                    }`}
                  >
                    {active && <Check size={13} aria-hidden="true" />}
                    {label}
                  </button>
                );
              })}
            </div>
            <AppInput
              className="mt-2"
              aria-label={group.noteLabel}
              value={extra}
              maxLength={600}
              placeholder={`其他补充，${group.placeholder}`}
              onChange={(event) => saveNotes(group.field, chosen, event.target.value)}
            />
          </fieldset>
        );
      })}
      <Field label="评估备注与训练诉求">
        <AppTextarea rows={2} maxLength={1600} value={data.feedback} placeholder="例如希望改善的体态、练习安排或学生反馈" onChange={(event) => update("feedback", event.target.value)} />
      </Field>
    </>
  );
}

function MoreBodyDetails({ data, update, dateField }: { data: AssessmentInput; update: UpdateInput; dateField: ReactNode }) {
  return (
    <details className={`${styles.disclosure} ui-disclosure`} open={data.goals.includes("康复理疗") || undefined}>
      <summary>补充资料与注意事项</summary>
      <div className={styles.additional}>
        <Field label="腰围（cm，推荐填写，用于腰高比）">
          <AppInput type="number" {...bounds.waist_cm} step="any" inputMode="decimal" value={data.waist_cm ?? ""} onChange={(event) => update("waist_cm", event.target.value ? Number(event.target.value) : null)} />
        </Field>
        {dateField}
        {noteFields.map(([key, label]) => (
          <Field key={key} label={label}>
            <AppTextarea value={data[key]} onChange={(event) => update(key, event.target.value)} rows={2} maxLength={1600} placeholder="无" />
          </Field>
        ))}
      </div>
    </details>
  );
}

function PhotoSlot({ view, photo, previewUrl, ready, disabled, uploading, upload, onRemoveLocal, sideControl }: {
  view: PhotoView;
  photo?: Photo;
  previewUrl?: string;
  ready: boolean;
  disabled: boolean;
  uploading: boolean;
  upload: (view: PhotoView, file: File) => void;
  onRemoveLocal?: (view: PhotoView) => void;
  sideControl?: ReactNode;
}) {
  const label = photoLabels[view];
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
      <PhotoUploadField
        inputAriaLabel={"上传" + label + "照片"}
        src={src}
        alt={label + "照片"}
        emptyLabel="点击或拖拽选择"
        uploadLabel={src ? "重拍" : "上传"}
        ready={ready}
        uploading={uploading}
        disabled={disabled}
        isLocalPreview={Boolean(previewUrl)}
        onFileSelect={(file) => upload(view, file)}
        onRemove={previewUrl && onRemoveLocal ? () => onRemoveLocal(view) : undefined}
        removeAriaLabel={`删除${label}照片`}
        footerLeft={sideControl ?? <span className={styles.desktopOnly}>{photoGuide[view]}</span>}
      />
      {photo?.side && !sideControl && <span className={styles.savedSide}>{photo.side === "left" ? "照片左侧" : "照片右侧"}</span>}
    </div>
  );
}

/**
 * 录入步骤条（精修版）：按真实录入状态显示三步完成情况，点击平滑滚动到对应区域。
 * 只做导航与提示，提交校验仍由表单和后端完成。
 */
function IntakeSteps({ progress, consent }: {
  progress: ReturnType<typeof assessmentIntakeProgress>;
  consent: boolean;
}) {
  const bodyMissing = progress.missing_measurements.length + (progress.needs_goal ? 1 : 0);
  const photosDone = progress.missing_views.length === 0;
  const steps = [
    { target: "intake-step-body", label: "身体数据", done: bodyMissing === 0, hint: bodyMissing ? `待补 ${bodyMissing} 项` : "已完成" },
    { target: "intake-step-photos", label: "体态照片", done: photosDone, hint: `${progress.uploaded_count}/3 已上传` },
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
            <span className={styles.stepIndex} aria-hidden="true">{step.done ? <Check size={14} className="ui-check" /> : index + 1}</span>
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
  studentName, editableName = false, onNameChange, phone, onPhoneChange, studentId, restartFromId,
  backToReport, customerStage, onCustomerStageChange, leadSource, onLeadSourceChange, leadIntent, onLeadIntentChange,
  defaultBackHref, defaultBackLabel,
  assessment, data, photos, localPreviews, progress, side, setSide,
  update, save, upload, onRemoveLocalPhoto, reset, disabled, working, busy, error, notice,
}: {
  studentName: string;
  editableName?: boolean;
  onNameChange?: (name: string) => void;
  phone?: string;
  onPhoneChange?: (phone: string) => void;
  studentId?: string;
  restartFromId?: string;
  backToReport: boolean;
  customerStage?: CustomerStage;
  onCustomerStageChange?: (stage: CustomerStage) => void;
  leadSource?: LeadSource | "";
  onLeadSourceChange?: (source: LeadSource | "") => void;
  leadIntent?: LeadIntent;
  onLeadIntentChange?: (intent: LeadIntent) => void;
  defaultBackHref?: string;
  defaultBackLabel?: string;
  assessment: Pick<Assessment, "id" | "analysis_result" | "task">;
  data: AssessmentInput;
  photos: Photo[];
  localPreviews?: Partial<Record<PhotoView, string>>;
  progress: ReturnType<typeof assessmentIntakeProgress>;
  side: Side;
  setSide: (side: Side) => void;
  update: UpdateInput;
  save: (generate: boolean) => void;
  upload: (view: PhotoView, file: File) => void;
  onRemoveLocalPhoto?: (view: PhotoView) => void;
  reset: () => void;
  disabled: boolean;
  working: boolean;
  busy?: Operation;
  error: string;
  notice: string;
}) {
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const done = progress.missing_views.length === 0;
  const photoHeading = "三视角体态照片上传";
  const returnId = backToReport && assessment.analysis_result ? assessment.id : restartFromId;
  const backHref = returnId && studentId ? `/workspace/students/${studentId}/preview?assessment=${returnId}` : (defaultBackHref ?? "/workspace");
  const backLabel = returnId ? "返回评估报告" : (defaultBackLabel ?? "返回档案列表");
  const title = restartFromId ? "重新初评" : backToReport ? "编辑会员体态评估" : "新建体态评估";
  const generateLabel = working
    ? assessment.task?.status === "queued" ? "等待分析" : "正在分析…"
    : busy === "generate" ? "正在提交…" : assessment.analysis_result || assessment.task?.status === "failed"
      ? "重新分析" : "开始AI体态分析";
  const dateField = (
    <div className={styles.field}>
      <label htmlFor="intake-expected-at">预计复测日期</label>
      <AppDatePicker
        id="intake-expected-at"
        mode="date"
        disabled={disabled}
        value={data.expected_at ?? ""}
        placeholder="选填，点击选择日期"
        onChange={(value) => update("expected_at", value || null)}
      />
    </div>
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const operation = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("data-operation");
    save(operation === "generate");
  }

  const form = (
    <form className={styles.form} onSubmit={submit} onReset={(event) => { event.preventDefault(); reset(); }}>
      <section id="intake-step-body" aria-labelledby="intake-body-title" className={`${styles.card} enter-stagger`} style={enterDelay(1)}>
        <div className={styles.cardHeader}>
          <div><UserRound size={20} aria-hidden="true" /><h2 id="intake-body-title">会员身体信息</h2></div>
          <span className={styles.step}><span className={styles.desktopOnly}>第 1 步</span><span className={styles.mobileOnly}>1/2</span></span>
        </div>
        <fieldset className={styles.fields} disabled={disabled}>
          {onCustomerStageChange && (
            <div className="grid gap-2.5 rounded-[var(--radius-sm)] bg-surface-muted/75 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-ink">客户身份</span>
                <div className="grid w-full grid-cols-2 rounded-full bg-white p-1 shadow-[var(--shadow-card)] sm:inline-flex sm:w-auto" role="group" aria-label="客户身份">
                  <button
                    type="button"
                    aria-pressed={customerStage === "lead"}
                    onClick={() => onCustomerStageChange("lead")}
                    className={
                      "min-h-9 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors " +
                      (customerStage === "lead" ? "bg-primary text-white" : "text-muted hover:text-ink")
                    }
                  >
                    潜在客户（默认）
                  </button>
                  <button
                    type="button"
                    aria-pressed={customerStage === "member"}
                    onClick={() => onCustomerStageChange("member")}
                    className={
                      "min-h-9 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors " +
                      (customerStage === "member" ? "bg-primary text-white" : "text-muted hover:text-ink")
                    }
                  >
                    正式会员
                  </button>
                </div>
              </div>
              <p className="text-xs text-muted">
                {customerStage === "lead"
                  ? "先到店评估促单，评估后自动记入「客户跟踪」；来源与意向度可留空，离店后再补录。"
                  : "已报名正式会员，评估完成后直接进入「学生档案」并开启课次记录。"}
              </p>
              {customerStage === "lead" && onLeadSourceChange && onLeadIntentChange && (
                <div className="grid gap-2.5 pt-1 sm:grid-cols-2">
                  <div className="grid gap-1 text-xs font-medium text-ink">
                    <span>线索来源（选填）</span>
                    <AppSelect
                      ariaLabel="潜客来源"
                      variant="compact"
                      value={leadSource ?? ""}
                      onValueChange={(value) => onLeadSourceChange(value as LeadSource | "")}
                      options={[
                        { value: "", label: "暂不填（离店后补录）" },
                        ...leadSources.map((key) => ({ value: key, label: leadSourceLabels[key] })),
                      ]}
                    />
                  </div>
                  <div className="grid gap-1 text-xs font-medium text-ink">
                    <span>当前意向度（选填）</span>
                    <AppSelect
                      ariaLabel="潜客意向度"
                      variant="compact"
                      value={leadIntent ?? "medium"}
                      onValueChange={(value) => onLeadIntentChange(value as LeadIntent)}
                      options={leadIntents.map((key) => ({ value: key, label: leadIntentLabels[key] }))}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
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
        </fieldset>
      </section>

      <section id="intake-step-photos" aria-label={photoHeading} className={`${styles.card} enter-stagger`} style={enterDelay(2)}>
        <div className={styles.cardHeader}>
          <div>
            <Camera size={20} aria-hidden="true" />
            <h2><span className={styles.desktopOnly}>{photoHeading}</span><span className={styles.mobileOnly}>上传三视角照片</span></h2>
          </div>
          <span className={styles.step} data-done={done || undefined} role="status">
            <span className={styles.desktopOnly}>第 2 步 · 已上传 {progress.uploaded_count}/3</span>
            <span className={styles.mobileOnly}>{progress.uploaded_count}/3 已上传</span>
          </span>
        </div>
        <div className={styles.photoInstructions}>
          <Lightbulb size={21} aria-hidden="true" />
          <p>
            <span className={styles.desktopOnly}>拍摄规范：请会员赤脚自然站立，着贴身瑜伽服，全身完整入镜，镜头与骨盆高度持平。</span>
            <span className={styles.mobileOnly}>请赤脚自然直立，保证正面、背面、侧面全身完整入镜。</span>
          </p>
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
              onRemoveLocal={onRemoveLocalPhoto}
              sideControl={view === "side" ? (
                <AppSelect
                  id="assessment-side"
                  ariaLabel="所拍侧别"
                  variant="compact"
                  value={side}
                  disabled={disabled}
                  onValueChange={(value) => setSide(value as Side)}
                  options={sideOptions}
                />
              ) : undefined}
            />
          );
        })}</div>
        <footer id="intake-step-confirm" className={styles.actions}>
          <div className={styles.confirmation}>
            <AppCheckbox
              id="intake-consent"
              checked={data.consent}
              disabled={disabled}
              required
              onCheckedChange={(checked) => update("consent", checked)}
              label="学生已同意使用照片进行 AI 评估"
            />
            <p><ShieldCheck size={16} aria-hidden="true" />照片仅用于本次体态生物力学评估与私教方案定制</p>
          </div>
          {error && <div ref={feedback} className={styles.feedback}><Feedback message={error} /></div>}
          <Feedback message={notice} tone="success" />
          {assessment.task?.status === "failed" && <Feedback message={assessment.task.error_message ?? "模型分析失败，请重试。"} />}
          <div className={styles.buttons}>
            <button type="reset" className={styles.secondary} disabled={disabled}>清空重填</button>
            <button className={styles.secondary} type="submit" formNoValidate disabled={disabled}>
              {busy === "save" ? "正在保存…" : "保存资料"}
            </button>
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

  const mobileLabel = restartFromId ? "重新初评" : backToReport ? "编辑体态评估" : "新建会员评估";

  return (
    <div className={styles.intake}>
      <header className={styles.top}>
        <div className={styles.topInner}>
          <Link href={backHref} className={styles.back} aria-label={backLabel}><ArrowLeft size={16} aria-hidden="true" /></Link>
          <div className={styles.mobileBrand}><h1>体态评估</h1><span>{mobileLabel}</span></div>
        </div>
      </header>
      <main className={styles.main}>
        <div className={styles.intro}>
          <div>
            <h1>{title}</h1>
            <p>{restartFromId ? "核对原资料和三视图，可按需换照。请重新确认分析授权，发布前会员仍查看原报告，发布后原初评将被删除。"
              : "录入会员资料并上传正面、背面、侧面站姿照片。评估后，老师可在报告中确认课次，生成结合瑜伽体式和普拉提的四阶段训练方案。"}</p>
          </div>
          <div className={styles.etaBadge} role="status">
            <Clock size={16} aria-hidden="true" />
            <span>{working ? assessment.task?.status === "queued" ? "评估已排队" : "正在分析评估资料"
              : assessment.task?.status === "failed" ? "分析未完成，可重新提交" : "提交后可离开，稍后从档案查看"}</span>
          </div>
        </div>
        <IntakeSteps progress={progress} consent={data.consent} />
        {form}
      </main>
    </div>
  );
}

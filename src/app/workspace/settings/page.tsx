"use client";

import { CheckCircle2, CloudUpload, RotateCcw, Save, Sparkles, XCircle } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { ServiceTest, SettingsView } from "@/lib/contracts";
import { useStaffAccount } from "@/components/staff/account";
import { errorMessage, request, send } from "@/lib/request";
import { Button, Feedback, Input, PageHeading, Status } from "@/components/staff/ui";

const services = [
  {
    id: "openai",
    name: "OpenAI 模型服务",
    subtitle: "用于体态图像识别与周期规划生成",
    icon: Sparkles,
    keys: [
      ["openai_model", "模型名称"],
      ["openai_base_url", "API Base URL"],
      ["openai_api_key", "API Key"],
      ["openai_timeout_ms", "请求超时（毫秒）"],
    ],
  },
  {
    id: "rustfs",
    name: "RustFS 对象存储",
    subtitle: "用于三视角体态原图与复测照片持久化",
    icon: CloudUpload,
    keys: [
      ["rustfs_endpoint", "Endpoint"],
      ["rustfs_bucket", "Bucket"],
      ["rustfs_access_key_id", "Access Key"],
      ["rustfs_secret_access_key", "Secret Key"],
    ],
  },
] as const;

type Service = typeof services[number];
type Edits = Record<string, string | null>;
type Inspection = { result: ServiceTest; draft: boolean; when: Date };

const sourceLabels = { manual: "管理员设置", env: "环境变量", unset: "未配置" } as const;

function ServicePanel({
  service,
  settings,
  onSaved,
}: {
  service: Service;
  settings: SettingsView;
  onSaved: (settings: SettingsView) => void;
}) {
  const [edits, setEdits] = useState<Edits>({});
  const [pending, setPending] = useState<"save" | "test" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [inspection, setInspection] = useState<Inspection>();
  const dirty = Object.keys(edits).length > 0;
  const Icon = service.icon;

  const allConfigured = service.keys.every(([key]) => {
    const field = settings[key];
    return field?.secret ? field.configured : Boolean(field?.value);
  });

  function update(key: string, value: string) {
    setEdits((prior) => {
      const next = { ...prior };
      if (value === "" && (settings[key]?.secret || !settings[key]?.value)) delete next[key];
      else next[key] = value;
      return next;
    });
    setInspection(undefined);
    setNotice("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending("save");
    setError("");
    setNotice("");
    try {
      const result = await send<{ settings: SettingsView }>("/api/settings", "PATCH", { values: edits });
      onSaved(result.settings);
      setEdits({});
      setInspection(undefined);
      setNotice("配置已保存。");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(null);
    }
  }

  async function runTest() {
    setPending("test");
    setInspection(undefined);
    setError("");
    try {
      const { result } = await send<{ result: ServiceTest }>("/api/settings/test", "POST", {
        service: service.id,
        ...(dirty ? { values: edits } : {}),
      });
      setInspection({ result, draft: dirty, when: new Date() });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(null);
    }
  }

  return (
    <section className="overflow-hidden rounded-[var(--radius-md)] bg-white shadow-[var(--shadow-card)]" aria-label={service.name}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--divider)] px-6 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className={"grid size-10 shrink-0 place-items-center rounded-[var(--radius-sm)] " + (service.id === "openai" ? "bg-primary-soft text-primary" : "bg-secondary-soft text-on-secondary-soft")}>
            <Icon size={19} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="font-[family-name:var(--display-font)] text-base font-semibold text-ink">{service.name}</h2>
            <p className="text-xs text-muted">{service.subtitle}</p>
          </div>
        </div>

        {dirty ? (
          <Status tone="warm">有未保存修改</Status>
        ) : inspection ? (
          inspection.result.connected && inspection.result.available ? (
            <Status tone="green">运行正常</Status>
          ) : (
            <Status tone="warm">{inspection.result.connected ? "功能异常" : "连接异常"}</Status>
          )
        ) : (
          <Status tone={allConfigured ? "green" : "neutral"}>{allConfigured ? "已配置" : "待配置"}</Status>
        )}
      </header>

      <form onSubmit={save} className="grid gap-5 p-6">
        <fieldset disabled={pending !== null} className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {service.keys.map(([key, label]) => {
            const field = settings[key];
            const override = Object.hasOwn(edits, key);
            const fromEnvironment = override && edits[key] === null;
            const source = field?.source ?? "unset";
            const value = override ? edits[key] : field?.secret ? "" : field?.value;
            const fieldId = `${service.id}-${key}`;

            return (
              <div className="grid min-w-0 content-start gap-1.5" key={key}>
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <label htmlFor={fieldId} className="text-xs font-medium text-ink">{label}</label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={"rounded-full px-2 py-0.5 text-[11px] font-medium " + (source === "manual" ? "bg-primary-soft text-primary" : "bg-surface-muted text-muted")}>
                      {sourceLabels[source]}{field?.secret ? (field.configured ? " · 已配置" : " · 未配置") : ""}
                    </span>
                    {(field?.source === "manual" || override) && (
                      <button
                        type="button"
                        onClick={() => { setEdits((prior) => ({ ...prior, [key]: null })); setInspection(undefined); setNotice(""); }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                      >
                        <RotateCcw size={11} aria-hidden="true" />
                        {fromEnvironment ? "将改用环境变量" : "清除回退"}
                      </button>
                    )}
                  </div>
                </div>
                <Input
                  id={fieldId}
                  type={field?.secret ? "password" : "text"}
                  autoComplete={field?.secret ? "new-password" : "off"}
                  value={value ?? ""}
                  placeholder={fromEnvironment ? "保存后回退至环境变量" : field?.secret && field.configured ? "凭据已配置（如需更换请输入新密钥）" : undefined}
                  onChange={(event) => update(key, event.target.value)}
                />
              </div>
            );
          })}
        </fieldset>

        {inspection && (
          <div role="status" className="grid gap-2.5 rounded-[var(--radius-sm)] border border-[var(--divider)] bg-surface-muted/65 p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span className="font-medium text-ink">最近测试结果 · {inspection.draft ? "未保存草案" : "当前生效配置"}</span>
              <time dateTime={inspection.when.toISOString()} className="tabular-nums">{inspection.when.toLocaleString("zh-CN")}</time>
            </div>
            <div className="grid gap-2 border-t border-[var(--divider)] pt-2 text-xs">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 font-medium text-ink">
                  {inspection.result.connected
                    ? <CheckCircle2 size={15} className="text-success" aria-hidden="true" />
                    : <XCircle size={15} className="text-error" aria-hidden="true" />}
                  <span>连接测试</span>
                  <span className="text-muted tabular-nums">{inspection.result.elapsed_ms} ms</span>
                </div>
                <Status tone={inspection.result.connected ? "green" : "warm"}>{inspection.result.connected ? "通过" : "失败"}</Status>
              </div>
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2">
                  {!inspection.result.connected || !inspection.result.available
                    ? <XCircle size={15} className="mt-0.5 shrink-0 text-error" aria-hidden="true" />
                    : <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-success" aria-hidden="true" />}
                  <div className="min-w-0">
                    <span className="font-medium text-ink">功能测试</span>
                    <p className="mt-0.5 break-words text-muted">{inspection.result.message}</p>
                  </div>
                </div>
                <Status tone={!inspection.result.connected ? "neutral" : inspection.result.available ? "green" : "warm"}>
                  {!inspection.result.connected ? "未执行" : inspection.result.available ? "通过" : "失败"}
                </Status>
              </div>
            </div>
          </div>
        )}

        <Feedback message={error} />
        <Feedback message={notice} tone="success" />

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[var(--divider)] pt-4">
          <Button kind="secondary" onClick={() => void runTest()} disabled={pending !== null}>
            {pending === "test" ? "测试中…" : "测试连接与功能"}
          </Button>
          <Button disabled={!dirty || pending !== null} type="submit">
            <Save size={15} aria-hidden="true" />
            {pending === "save" ? "正在保存…" : "保存"}
          </Button>
        </div>
      </form>
    </section>
  );
}

export default function SettingsPage() {
  const admin = useStaffAccount().role === "admin";
  const [settings, setSettings] = useState<SettingsView>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!admin) return;
    const controller = new AbortController();
    request<{ settings: SettingsView }>("/api/settings", { signal: controller.signal })
      .then((result) => setSettings(result.settings))
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [admin]);

  if (!admin) return <Feedback message="只有管理员可以访问后台服务配置。" />;
  return (
    <div className="grid min-w-0 gap-5">
      <PageHeading
        title="后台服务配置"
        detail="配置 AI 体态分析模型与 RustFS 对象存储参数；敏感凭据仅展示配置状态，支持清除手动覆盖值并回退至环境变量。"
      />
      <Feedback message={error} />
      {!settings && !error && (
        <div className="grid items-start gap-5" role="status" aria-label="正在读取配置">
          <div className="grid gap-4 rounded-[var(--radius-md)] bg-white p-6 shadow-[var(--shadow-card)]">
            <p className="text-sm text-muted">正在读取后台服务配置…</p>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="h-11 rounded-xl bg-surface-muted" />
              <div className="h-11 rounded-xl bg-surface-muted" />
            </div>
          </div>
        </div>
      )}
      {settings && (
        <div className="grid items-start gap-5">
          {services.map((service) => <ServicePanel key={service.id} service={service} settings={settings} onSaved={setSettings} />)}
        </div>
      )}
    </div>
  );
}

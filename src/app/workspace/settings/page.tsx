"use client";

import { Cable, RotateCcw } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { ServiceTest, SettingsView } from "@/lib/contracts";
import { useStaffAccount } from "@/components/staff/account";
import { errorMessage, request, send } from "@/components/staff/request";
import { Button, Feedback, Field, Input, PageHeading, Panel, Status } from "@/components/staff/ui";
import styles from "../admin.module.css";

const services = [
  {
    id: "openai",
    name: "OpenAI Responses API",
    testDetail: "用合成图片检查已选模型的图像输入和结构化输出。",
    keys: [
      ["OPENAI_BASE_URL", "接口地址"],
      ["OPENAI_MODEL", "模型"],
      ["OPENAI_API_KEY", "API 密钥"],
      ["OPENAI_TIMEOUT_MS", "请求超时（毫秒）"],
    ],
  },
  {
    id: "rustfs",
    name: "RustFS",
    testDetail: "在专用前缀写入并读回测试对象，检查存储桶的实际读写权限。",
    keys: [
      ["RUSTFS_ENDPOINT", "连接地址"],
      ["RUSTFS_BUCKET", "私有存储桶"],
      ["RUSTFS_ACCESS_KEY_ID", "访问密钥 ID"],
      ["RUSTFS_SECRET_ACCESS_KEY", "访问密钥"],
    ],
  },
] as const;

type Service = typeof services[number];
type Edits = Record<string, string | null>;
type Inspection = { result: ServiceTest; draft: boolean; when: Date };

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
  const [pending, setPending] = useState<"save" | "current" | "draft" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [inspection, setInspection] = useState<Inspection>();
  const dirty = Object.keys(edits).length > 0;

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

  async function test(draft: boolean) {
    setPending(draft ? "draft" : "current");
    setInspection(undefined);
    setError("");
    try {
      const { result } = await send<{ result: ServiceTest }>("/api/settings/test", "POST", {
        service: service.id,
        ...(draft ? { values: edits } : {}),
      });
      setInspection({ result, draft, when: new Date() });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(null);
    }
  }

  return (
    <Panel title={service.name} className={styles.service} action={dirty && <Status tone="warm">有未保存的修改</Status>}>
      <form onSubmit={save} className="grid gap-5 p-[var(--panel-pad)]">
        <fieldset disabled={pending !== null} className={styles.settingsFields}>
          {service.keys.map(([key, name]) => {
            const field = settings[key];
            const override = Object.hasOwn(edits, key);
            const fromEnvironment = override && edits[key] === null;
            const source = field?.source === "manual" ? "后台配置" : field?.source === "env" ? "环境变量" : "未配置";
            const value = override ? edits[key] : field?.secret ? "" : field?.value;
            return (
              <div className="grid min-w-0 content-start gap-1" key={key}>
                <Field label={name} hint={"当前来源：" + source + (field?.secret ? field.configured ? "，凭据已配置。" : "，凭据未配置。" : "。")}>
                  <Input
                    type={field?.secret ? "password" : "text"}
                    autoComplete={field?.secret ? "new-password" : "off"}
                    value={value ?? ""}
                    placeholder={fromEnvironment ? "保存后使用环境变量" : field?.secret && field.configured ? "输入新值以替换" : undefined}
                    onChange={(event) => update(key, event.target.value)}
                  />
                </Field>
                {(field?.source === "manual" || override) &&
                  <button
                    type="button"
                    className="inline-flex min-h-9 w-fit items-center gap-1.5 px-1 text-xs font-semibold text-pine underline-offset-4 hover:underline focus-visible:outline-2"
                    onClick={() => { setEdits((prior) => ({ ...prior, [key]: null })); setInspection(undefined); setNotice(""); }}
                  >
                    <RotateCcw size={13} aria-hidden="true" /> {fromEnvironment ? "将改用环境变量" : "改用环境变量"}
                  </button>}
              </div>
            );
          })}
        </fieldset>
        <Feedback message={error} />
        <Feedback message={notice} tone="success" />
        <div className="grid gap-3 border-t border-line pt-4">
          <div className={styles.serviceActions}>
            <p className="text-sm leading-6 text-muted">{service.testDetail}</p>
            <div className="flex flex-wrap gap-2">
            <Button kind="secondary" onClick={() => test(false)} disabled={pending !== null}>
              <Cable size={16} aria-hidden="true" /> {pending === "current" ? "测试中…" : "测试当前配置"}
            </Button>
            {dirty && <Button kind="secondary" onClick={() => test(true)} disabled={pending !== null}>{pending === "draft" ? "测试中…" : "测试此草案"}</Button>}
              <Button disabled={!dirty || pending !== null} type="submit">{pending === "save" ? "正在保存…" : "保存配置"}</Button>
            </div>
          </div>
          {inspection && (
            <div role="status" className="grid gap-2 rounded-md border border-line bg-surface-muted p-3 text-sm">
              <p className="font-semibold text-pine">测试结果 · {inspection.draft ? "配置草案" : "当前配置"}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Status tone={inspection.result.connected ? "green" : "warm"}>连接{inspection.result.connected ? "通过" : "失败"}</Status>
                <Status tone={inspection.result.available ? "green" : "warm"}>功能{!inspection.result.connected ? "未执行" : inspection.result.available ? "通过" : "失败"}</Status>
                <span className="tabular-nums text-muted">{inspection.result.elapsedMs} ms</span>
              </div>
              <p className="text-muted">{inspection.result.message}</p>
              <time className="text-xs text-muted" dateTime={inspection.when.toISOString()}>{inspection.when.toLocaleString("zh-CN")}</time>
            </div>
          )}
        </div>
      </form>
    </Panel>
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
    <>
      <PageHeading title="后台服务配置" detail="已保存的后台设置优先。清除某项覆盖后，使用部署环境提供的值。" />
      <Feedback message={error} />
      {!settings && !error && (
        <div className="grid items-start gap-5" role="status" aria-label="正在读取配置">
          <div className="grid gap-4 rounded-[var(--radius-md)] border border-line bg-white p-6">
            <p className="text-sm text-muted">正在读取 OpenAI Responses API 配置…</p>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="h-11 rounded-xl bg-surface-muted" />
              <div className="h-11 rounded-xl bg-surface-muted" />
              <div className="h-11 rounded-xl bg-surface-muted" />
              <div className="h-11 rounded-xl bg-surface-muted" />
            </div>
          </div>
          <div className="grid gap-4 rounded-[var(--radius-md)] border border-line bg-white p-6">
            <p className="text-sm text-muted">正在读取 RustFS 配置…</p>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="h-11 rounded-xl bg-surface-muted" />
              <div className="h-11 rounded-xl bg-surface-muted" />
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
    </>
  );
}

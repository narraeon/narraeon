import { useState } from "react";
import {
  imageProviderPresets,
  type ImageConnectionView,
  type ImageProviderId,
  type SaveImageConnectionInput,
} from "../protocol/imageConnections.ts";
import { isSameModelServiceOrigin } from "../protocol/modelConnections.ts";
import { uiText } from "./i18n.ts";

function connectionForm(connection?: ImageConnectionView) {
  const provider = connection?.provider ?? "openai_images";
  const preset = imageProviderPresets[provider];
  return {
    provider,
    name: connection?.name ?? preset.label,
    baseUrl: connection?.baseUrl ?? preset.baseUrl,
    model: connection?.model ?? preset.model,
    apiKey: "",
    clearKey: false,
    toolModel: connection?.toolModel ?? "",
    workflow: connection?.comfy
      ? JSON.stringify(connection.comfy.workflow, null, 2)
      : "",
    promptNode: connection?.comfy?.promptNode ?? "",
    promptInput: connection?.comfy?.promptInput ?? "text",
    outputNode: connection?.comfy?.outputNode ?? "",
  };
}

export function ImageConnectionForm({
  connection,
  dirty,
  onDirty,
  onReset,
  onSave,
}: {
  connection: ImageConnectionView | undefined;
  dirty: boolean;
  onDirty: () => void;
  onReset: () => void;
  onSave: (input: SaveImageConnectionInput) => void;
}): React.JSX.Element {
  const [form, setForm] = useState(() => connectionForm(connection));
  const [error, setError] = useState("");
  const local = form.provider === "sd_webui" || form.provider === "comfyui";
  const savedKey =
    connection?.hasApiKey === true &&
    connection.provider === form.provider &&
    isSameModelServiceOrigin(connection.baseUrl, form.baseUrl);
  function edit(fields: Partial<typeof form>) {
    setForm((previous) => ({ ...previous, ...fields }));
    setError("");
    onDirty();
  }
  function chooseProvider(provider: ImageProviderId) {
    const preset = imageProviderPresets[provider];
    edit({
      ...connectionForm(),
      baseUrl: preset.baseUrl,
      model: preset.model,
      name:
        form.name === imageProviderPresets[form.provider].label
          ? preset.label
          : form.name,
      provider,
    });
  }
  function save() {
    const input: SaveImageConnectionInput = {
      ...(connection === undefined
        ? {}
        : { connectionId: connection.connectionId }),
      name: form.name.trim(),
      provider: form.provider,
      baseUrl: form.baseUrl.trim(),
      model: form.model.trim(),
      ...(form.clearKey
        ? { apiKey: "" }
        : form.apiKey
          ? { apiKey: form.apiKey }
          : {}),
      ...(form.provider === "openai_responses_image" && form.toolModel.trim()
        ? { toolModel: form.toolModel.trim() }
        : {}),
    };
    if (form.provider === "comfyui") {
      try {
        const workflow: unknown = JSON.parse(form.workflow);
        if (
          typeof workflow !== "object" ||
          !workflow ||
          Array.isArray(workflow)
        )
          throw new Error();
        input.comfy = {
          workflow: { ...workflow },
          promptNode: form.promptNode.trim(),
          promptInput: form.promptInput.trim(),
          outputNode: form.outputNode.trim(),
        };
      } catch {
        setError(uiText("请粘贴 ComfyUI 导出的 API 格式工作流 JSON。"));
        return;
      }
    }
    onSave(input);
  }
  return (
    <form
      className="image-connection-form"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <h3>{uiText(connection ? "编辑生图连接" : "新建生图连接")}</h3>
      <label>
        {uiText("生图服务")}
        <select
          value={form.provider}
          onChange={(e) => chooseProvider(e.target.value as ImageProviderId)}
        >
          {Object.entries(imageProviderPresets).map(([id, preset]) => (
            <option key={id} value={id}>
              {uiText(preset.label)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {uiText("连接名称")}
        <input
          required
          value={form.name}
          onChange={(e) => edit({ name: e.target.value })}
        />
      </label>
      <label>
        {uiText("服务地址")}
        <input
          required
          type="url"
          spellCheck={false}
          value={form.baseUrl}
          onChange={(e) => {
            const baseUrl = e.target.value;
            edit({
              baseUrl,
              ...(isSameModelServiceOrigin(form.baseUrl, baseUrl)
                ? {}
                : { apiKey: "" }),
            });
          }}
        />
      </label>
      {(form.provider === "qwen_images" ||
        form.provider.startsWith("dashscope_")) && (
        <p className="field-note">
          {uiText(
            "在百炼控制台确认服务地址与 API Key 属于同一地域和工作空间。",
          )}
        </p>
      )}
      {form.provider !== "comfyui" && form.provider !== "stability" && (
        <label>
          {uiText(
            form.provider === "sd_webui" ? "Checkpoint（可选）" : "模型 ID",
          )}
          <input
            required={form.provider !== "sd_webui"}
            spellCheck={false}
            value={form.model}
            onChange={(e) => edit({ model: e.target.value })}
          />
        </label>
      )}
      {form.provider === "openai_responses_image" && (
        <label>
          {uiText("生图工具模型（可选）")}
          <input
            value={form.toolModel}
            onChange={(e) => edit({ toolModel: e.target.value })}
          />
        </label>
      )}
      <label>
        {uiText(
          form.provider === "sd_webui"
            ? "用户名:密码（可选）"
            : local
              ? "API Key（可选）"
              : "API Key",
        )}
        <input
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          value={form.apiKey}
          placeholder={
            savedKey && !form.clearKey ? uiText("已保存，留空沿用") : ""
          }
          required={!local && !savedKey}
          onChange={(e) => edit({ apiKey: e.target.value, clearKey: false })}
        />
      </label>
      {savedKey && local && (
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={form.clearKey}
            onChange={(e) => edit({ clearKey: e.target.checked, apiKey: "" })}
          />
          {uiText("清除已保存的凭据")}
        </label>
      )}
      {form.provider === "comfyui" && (
        <>
          <label>
            {uiText("工作流 JSON（API 格式）")}
            <textarea
              required
              rows={6}
              spellCheck={false}
              value={form.workflow}
              onChange={(e) => edit({ workflow: e.target.value })}
            />
          </label>
          <div className="two-column-fields">
            <label>
              {uiText("提示词节点 ID")}
              <input
                required
                value={form.promptNode}
                onChange={(e) => edit({ promptNode: e.target.value })}
              />
            </label>
            <label>
              {uiText("提示词输入字段")}
              <input
                required
                value={form.promptInput}
                onChange={(e) => edit({ promptInput: e.target.value })}
              />
            </label>
          </div>
          <label>
            {uiText("图片输出节点 ID")}
            <input
              required
              value={form.outputNode}
              onChange={(e) => edit({ outputNode: e.target.value })}
            />
          </label>
        </>
      )}
      {error && (
        <p className="feedback-message feedback-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" className="primary-button">
          {uiText("保存生图连接")}
        </button>
        {dirty && (
          <button type="button" className="secondary-button" onClick={onReset}>
            {uiText("撤销表单修改")}
          </button>
        )}
      </div>
    </form>
  );
}

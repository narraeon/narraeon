import { objectPreferenceIssues } from "./objectPreferenceIssues.ts";
import { useId, useState } from "react";
import type {
  EffectiveObjectChoice,
  ObjectPromptSurface,
} from "../protocol/objectPreferences.ts";
import type { ModelConnectionLibraryView } from "../protocol/modelConnections.ts";
import { uiText } from "./i18n.ts";
import { SyncNotice } from "./SyncNotice.tsx";
import type { PlayPresetLibrary } from "./PromptPreviewScreen.tsx";
import type { useObjectPreferences } from "./useObjectPreferences.ts";

type Preferences = ReturnType<typeof useObjectPreferences>;

export function ObjectPreferencesPanel({
  preferences,
  presets,
  model,
}: {
  preferences: Preferences;
  presets: PlayPresetLibrary;
  model: ModelConnectionLibraryView;
}) {
  const id = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { view } = preferences;
  async function save(change: Parameters<Preferences["change"]>[0]) {
    setSaving(true);
    setError("");
    try {
      await preferences.change(change);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : uiText("操作失败"));
    } finally {
      setSaving(false);
    }
  }
  const issues = objectPreferenceIssues(view);
  return (
    <details className="object-preferences">
      <summary>{uiText("编排与模型偏好")}</summary>
      <SyncNotice
        failed={preferences.syncFailed}
        reason={preferences.syncError}
        onRead={() => preferences.reload()}
      />
      {view === undefined ? (
        preferences.syncFailed ? null : (
          <p role="status">{uiText("正在加载…")}</p>
        )
      ) : (
        <fieldset disabled={saving || preferences.pending}>
          <legend className="visually-hidden">
            {uiText("编排与模型偏好")}
          </legend>
          {issues.map((issue) => (
            <p key={issue} role="status">
              {issue}
            </p>
          ))}
          <div className="object-preferences-choices">
            <Choice
              label={uiText("编排方案")}
              choice={view.preset}
              options={presets.presets.filter(
                ({ enabled }) => enabled !== false,
              )}
              onChange={(value) => void save({ kind: "preset", id: value })}
            />
            <Choice
              label={uiText("模型连接")}
              choice={view.connection}
              options={model.connections}
              onChange={(value) => void save({ kind: "connection", id: value })}
            />
          </div>
          {(["play", "author"] as const).map((surface: ObjectPromptSurface) =>
            view.prompts[surface].length === 0 ? null : (
              <details key={surface}>
                <summary>
                  {surface === "play"
                    ? uiText("游玩提示词")
                    : uiText("作者提示词")}
                </summary>
                <ul className="object-prompt-switches">
                  {view.prompts[surface].map((prompt, index) => {
                    const inputId = `${id}-${surface}-${index}`;
                    return (
                      <li key={prompt.entry}>
                        <label htmlFor={prompt.required ? undefined : inputId}>
                          {prompt.name}
                        </label>
                        <span id={inputId + "-status"}>
                          {!prompt.applies
                            ? uiText("不适用于当前玩法")
                            : prompt.enabled
                              ? uiText("已启用")
                              : uiText("已停用")}
                          {prompt.required && ` · ${uiText("必选")}`}
                        </span>
                        {prompt.required ? null : (
                          <select
                            id={inputId}
                            aria-describedby={inputId + "-status"}
                            value={
                              prompt.local === null
                                ? "inherit"
                                : prompt.local
                                  ? "on"
                                  : "off"
                            }
                            onChange={(event) => {
                              if (!view.preset.id) return;
                              const value = event.currentTarget.value;
                              void save({
                                kind: "prompt",
                                presetId: view.preset.id,
                                surface,
                                entry: prompt.entry,
                                enabled:
                                  value === "inherit" ? null : value === "on",
                              });
                            }}
                          >
                            <option value="inherit">
                              {uiText("跟随方案")}
                            </option>
                            <option value="on">{uiText("开启")}</option>
                            <option value="off">{uiText("关闭提示词")}</option>
                          </select>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </details>
            ),
          )}
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

function Choice({
  label,
  choice,
  options,
  onChange,
}: {
  label: string;
  choice: EffectiveObjectChoice;
  options: readonly { id: string; name: string }[];
  onChange: (value: string | null) => void;
}) {
  const id = useId();
  const unavailable =
    choice.source === "local" && !options.some(({ id }) => id === choice.id);
  return (
    <div className="object-preferences-choice">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        aria-describedby={id + "-source"}
        value={choice.source === "local" ? (choice.id ?? "") : ""}
        onChange={(event) => onChange(event.currentTarget.value || null)}
      >
        <option value="">{uiText("跟随工作区")}</option>
        {unavailable && (
          <option value={choice.id ?? ""} disabled>
            {choice.name ?? uiText("已删除")}
          </option>
        )}
        {options.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <span className="object-choice-source" id={id + "-source"}>
        {choice.name ?? (unavailable ? uiText("已删除") : uiText("未设置"))}
        {" · "}
        {choice.source === "local" ? uiText("本页指定") : uiText("工作区默认")}
      </span>
    </div>
  );
}

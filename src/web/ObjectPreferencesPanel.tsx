import { objectPreferenceIssues } from "./objectPreferenceIssues.ts";
import { useId, useState } from "react";
import type {
  ObjectPreferencesView,
  ObjectTarget,
  ObjectPromptSurface,
  ObjectPromptChoice,
} from "../protocol/objectPreferences.ts";
import type { ModelConnectionLibraryView } from "../protocol/modelConnections.ts";
import { getWebLocale, uiText } from "./i18n.ts";
import { builtinPlayPrompts } from "../shared/ordered-play-prompts.ts";
import { localPlayPromptNavigation } from "./play-prompt-mode-data.ts";
import { SyncNotice } from "./SyncNotice.tsx";
import type { PlayPresetLibrary } from "./PromptPreviewScreen.tsx";
import type { useObjectPreferences } from "./useObjectPreferences.ts";

type Preferences = ReturnType<typeof useObjectPreferences>;

export function ObjectPreferencesPanel({
  preferences,
  presets,
  model,
  kind,
}: {
  preferences: Preferences;
  presets: PlayPresetLibrary;
  model: ModelConnectionLibraryView;
  kind: ObjectTarget["kind"];
}) {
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
              presetResetLabel={uiText(
                kind === "world" ? "使用玩法默认" : "跟随内容包推荐",
              )}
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
                <ObjectPromptSwitches
                  surface={surface}
                  prompts={view.prompts[surface]}
                  onChange={(entry, enabled) => {
                    if (!view.preset.id) return;
                    void save({
                      kind: "prompt",
                      presetId: view.preset.id,
                      surface,
                      entry,
                      enabled,
                    });
                  }}
                />
              </details>
            ),
          )}
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

function ObjectPromptSwitches({
  surface,
  prompts,
  onChange,
}: {
  surface: ObjectPromptSurface;
  prompts: ObjectPromptChoice[];
  onChange: (entry: string, enabled: boolean | null) => void;
}) {
  const navigation =
    surface === "play"
      ? localPlayPromptNavigation(prompts, builtinPlayPrompts(getWebLocale()))
      : { common: prompts, remaining: [], conflicts: [] };
  const list = (choices: ObjectPromptChoice[]) => (
    <ul className="object-prompt-switches">
      {choices.map((prompt) => (
        <ObjectPromptSwitch
          key={prompt.entry}
          prompt={prompt}
          onChange={(value) => onChange(prompt.entry, value)}
        />
      ))}
    </ul>
  );
  return (
    <>
      {navigation.conflicts.map((conflict) => (
        <p role="status" key={conflict}>
          {conflict}
        </p>
      ))}
      {list(navigation.common)}
      {navigation.remaining.length > 0 && (
        <details>
          <summary>
            {uiText("其他提示词（{count}项，其中{enabled}项已启用）", {
              count: String(navigation.remaining.length),
              enabled: String(
                navigation.remaining.filter(({ enabled }) => enabled).length,
              ),
            })}
          </summary>
          <p>{uiText("折叠仅影响显示，不改变实际生效的提示词。")}</p>
          {list(navigation.remaining)}
        </details>
      )}
    </>
  );
}

function ObjectPromptSwitch({
  prompt,
  onChange,
}: {
  prompt: ObjectPromptChoice;
  onChange: (value: boolean | null) => void;
}) {
  const inputId = useId();
  return (
    <li>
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
            prompt.local === null ? "inherit" : prompt.local ? "on" : "off"
          }
          onChange={(event) => {
            const value = event.currentTarget.value;
            onChange(value === "inherit" ? null : value === "on");
          }}
        >
          <option value="inherit">{uiText("跟随方案")}</option>
          <option value="on">{uiText("开启")}</option>
          <option value="off">{uiText("关闭提示词")}</option>
        </select>
      )}
    </li>
  );
}

function Choice({
  label,
  choice,
  options,
  onChange,
  presetResetLabel,
}: {
  label: string;
  choice: ObjectPreferencesView["preset"] | ObjectPreferencesView["connection"];
  presetResetLabel?: string;
  options: readonly { id: string; name: string }[];
  onChange: (value: string | null) => void;
}) {
  const id = useId();
  const unknown =
    "unknownTemplateKey" in choice ? choice.unknownTemplateKey : undefined;
  const unavailable =
    choice.source === "local" && !options.some(({ id }) => id === choice.id);
  return (
    <div className="object-preferences-choice">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        aria-describedby={id + "-source"}
        value={
          unknown
            ? "unknown-template"
            : choice.source === "local"
              ? (choice.id ?? "")
              : ""
        }
        onChange={(event) => onChange(event.currentTarget.value || null)}
      >
        <option value="">{presetResetLabel ?? uiText("跟随工作区")}</option>
        {unknown && (
          <option value="unknown-template" disabled>
            {uiText("未知模板 {name}", { name: unknown })}
          </option>
        )}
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
        {uiText(
          choice.source === "local"
            ? "本页指定"
            : choice.source === "recommendation"
              ? "内容包推荐"
              : choice.source === "fallback"
                ? "玩法默认"
                : "工作区默认",
        )}
      </span>
    </div>
  );
}

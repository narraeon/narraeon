import {
  objectPreferenceIssues,
  objectPreferenceSourceLabel,
} from "./objectPreferenceIssues.ts";
import { useId, useState } from "react";
import type {
  ObjectPreferencesView,
  ObjectTarget,
  ObjectPromptSurface,
  ObjectPromptChoice,
  ObjectPreferenceChange,
} from "../protocol/objectPreferences.ts";
import type { ModelConnectionLibraryView } from "../protocol/modelConnections.ts";
import { uiText } from "./i18n.ts";
import type { PromptGroup } from "../shared/ordered-play-prompts.ts";
import { groupNames, objectPromptConflicts } from "./play-prompt-mode-data.ts";
import { SyncNotice } from "./SyncNotice.tsx";
import type { PlayPresetLibrary } from "./PromptPreviewScreen.tsx";
import type { useObjectPreferences } from "./useObjectPreferences.ts";

type Preferences = ReturnType<typeof useObjectPreferences>;

export function ObjectPreferencesPanel({
  preferences,
  presets,
  model,
  kind,
  surfaces = ["play", "author"],
}: {
  preferences: Preferences;
  presets: PlayPresetLibrary;
  model: ModelConnectionLibraryView;
  kind: ObjectTarget["kind"];
  surfaces?: readonly ObjectPromptSurface[];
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
      <summary>{uiText("玩法与模型偏好")}</summary>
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
            {uiText("玩法与模型偏好")}
          </legend>
          {issues.map((issue) => (
            <p key={issue} role="status">
              {issue}
            </p>
          ))}
          <div className="object-preferences-choices">
            <Choice
              label={uiText("玩法")}
              choice={view.preset}
              presetResetLabel={uiText(
                kind === "world" ? "使用默认玩法" : "跟随内容包推荐",
              )}
              options={presets.presets.filter(
                ({ validation }) => validation.status === "valid",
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
          {surfaces.map((surface) =>
            view.prompts[surface].length === 0 ? null : (
              <details key={surface}>
                <summary>
                  {surface === "play"
                    ? uiText("游玩提示词")
                    : uiText("作者提示词")}
                </summary>
                {view.preset.id !== null && (
                  <ObjectPromptSwitches
                    presetId={view.preset.id}
                    surface={surface}
                    prompts={view.prompts[surface]}
                    onChange={(change) => void save(change)}
                  />
                )}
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
  presetId,
  surface,
  prompts,
  onChange,
}: {
  presetId: string;
  surface: ObjectPromptSurface;
  prompts: ObjectPromptChoice[];
  onChange: (change: ObjectPreferenceChange) => void;
}) {
  const groups = new Map<PromptGroup, ObjectPromptChoice[]>();
  for (const prompt of prompts) {
    if (prompt.group !== undefined)
      groups.set(prompt.group, [...(groups.get(prompt.group) ?? []), prompt]);
  }
  const rendered = new Set<PromptGroup>();
  return (
    <>
      {surface === "play" &&
        objectPromptConflicts(prompts).map((conflict) => (
          <p role="status" key={conflict}>
            {conflict}
          </p>
        ))}
      <ul className="object-prompt-switches">
        {prompts.map((prompt) => {
          if (prompt.group !== undefined) {
            const group = prompt.group;
            if (rendered.has(group)) return null;
            rendered.add(group);
            const members = groups.get(group)!;
            const select = (selection: string | false | null) =>
              onChange({
                kind: "prompt-group",
                presetId,
                surface,
                group,
                selection,
              });
            if (members.length > 1)
              return (
                <ObjectPromptGroup
                  key={group}
                  group={group}
                  members={members}
                  onChange={select}
                />
              );
            return (
              <ObjectPromptSwitch
                key={prompt.entry}
                prompt={prompt}
                onChange={(value) =>
                  select(value === true ? prompt.entry : value)
                }
              />
            );
          }
          return (
            <ObjectPromptSwitch
              key={prompt.entry}
              prompt={prompt}
              onChange={(enabled) =>
                onChange({
                  kind: "prompt",
                  presetId,
                  surface,
                  entry: prompt.entry,
                  enabled,
                })
              }
            />
          );
        })}
      </ul>
    </>
  );
}

function ObjectPromptGroup({
  group,
  members,
  onChange,
}: {
  group: PromptGroup;
  members: readonly ObjectPromptChoice[];
  onChange: (selection: string | false | null) => void;
}) {
  const id = useId();
  const local = members.find((member) => member.local === true);
  const explicitlyOff = members.every((member) => member.local === false);
  const partialOff =
    !explicitlyOff &&
    !local &&
    members.some((member) => member.local === false);
  const optionName = (member: ObjectPromptChoice) =>
    member.applies
      ? member.name
      : member.name + " · " + uiText("不适用于当前判定工具");
  const defaultMember = members.find(({ defaultEnabled }) => defaultEnabled);
  const defaultName = defaultMember
    ? optionName(defaultMember)
    : uiText("不启用");
  const effective =
    members.find(({ enabled, applies }) => enabled && applies)?.name ??
    uiText("不启用");
  const inactiveSelection = members.find(
    ({ enabled, applies }) => enabled && !applies,
  );
  return (
    <li>
      <label htmlFor={id}>{uiText(groupNames[group])}</label>
      <span id={id + "-status"}>
        {effective}
        {inactiveSelection && <> · {optionName(inactiveSelection)}</>}
      </span>
      <select
        id={id}
        aria-describedby={id + "-status"}
        value={
          local?.entry ??
          (explicitlyOff ? "off" : partialOff ? "custom" : "inherit")
        }
        onChange={(event) => {
          const value = event.currentTarget.value;
          onChange(
            value === "inherit" ? null : value === "off" ? false : value,
          );
        }}
      >
        <option value="inherit">
          {uiText("跟随玩法（{name}）", { name: defaultName })}
        </option>
        {partialOff && (
          <option value="custom" disabled>
            {uiText("自定义/混合")}
          </option>
        )}
        {members.map((member) => (
          <option key={member.entry} value={member.entry}>
            {optionName(member)}
          </option>
        ))}
        <option value="off">{uiText("不启用")}</option>
      </select>
    </li>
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
          ? uiText("不适用于当前判定工具")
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
          <option value="inherit">
            {uiText("跟随玩法（{name}）", {
              name: uiText(prompt.defaultEnabled ? "开启" : "关闭提示词"),
            })}
          </option>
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
        {objectPreferenceSourceLabel(choice.source)}
      </span>
    </div>
  );
}

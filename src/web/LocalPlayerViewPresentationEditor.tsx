import { useId } from "react";
import type { ContentTreeFile } from "../protocol/v1.ts";
import {
  parsePlayerViewPresentation,
  playerViewMounts,
  playerViewResourceKind,
  type PlayerViewPresentation,
} from "../shared/player-view-presentation.ts";
import { browserUUID } from "./browser-uuid.ts";
import { mountLabel } from "./playPresetEditorLabels.ts";
import { uiText } from "./i18n.ts";

export function LocalPlayerViewPresentationEditor({
  files,
  presentation,
  items,
  onChange,
}: {
  files: readonly ContentTreeFile[];
  presentation?: PlayerViewPresentation | undefined;
  items: readonly { id: string; label: string }[];
  onChange: (value: PlayerViewPresentation | undefined) => void;
}): React.JSX.Element {
  const rendererId = useId();
  const resources = files.flatMap(({ path, encoding }) =>
    path.startsWith("control/") && encoding === undefined
      ? [path.slice("control/".length)]
      : [],
  );
  const rendererPaths = resources.filter(
    (path) => playerViewResourceKind(path) === "renderer",
  );
  const hasRenderer = rendererPaths.length > 0;
  const mode =
    presentation === undefined
      ? "default"
      : presentation.renderer === undefined
        ? "native"
        : presentation.rendererMode;
  const value = presentation ?? parsePlayerViewPresentation({}, [])!;
  const update = (patch: Partial<PlayerViewPresentation>) =>
    onChange({ ...value, ...patch });
  const updateConfig = (patch: Partial<PlayerViewPresentation["config"]>) =>
    update({ config: { ...value.config, ...patch } });
  const chooseMode = (choice: string) => {
    if (choice === "default") return onChange(undefined);
    if (choice === "native") {
      const next = { ...value, rendererMode: "document" as const };
      delete next.renderer;
      delete next.regex;
      delete next.scripts;
      delete next.assets;
      onChange(next);
      return;
    }
    if ((choice === "document" || choice === "app") && hasRenderer)
      update({
        rendererMode: choice,
        renderer: value.renderer ?? rendererPaths[0]!,
      });
  };
  const toggle = (
    kind: "scripts" | "assets",
    path: string,
    checked: boolean,
  ) => {
    const paths = value[kind] ?? [];
    update({
      [kind]: checked
        ? [...paths.filter((entry) => entry !== path), path]
        : paths.filter((entry) => entry !== path),
    });
  };

  return (
    <details className="player-view-presentation-settings">
      <summary>{uiText("玩家视图呈现")}</summary>
      <label>
        {uiText("显示方式")}
        <select
          value={mode}
          onChange={(event) => chooseMode(event.currentTarget.value)}
        >
          <option value="default">{uiText("跟随通用显示")}</option>
          <option value="native">{uiText("普通卡片")}</option>
          <option value="document" disabled={!hasRenderer}>
            {uiText("自定义 HTML（不运行脚本）")}
          </option>
          <option value="app" disabled={!hasRenderer}>
            {uiText("自定义界面（需要脚本授权）")}
          </option>
        </select>
      </label>
      {mode === "document" && (
        <p className="field-note">
          {uiText(
            "模板用 <!-- narraeon:content --> 放置显示后内容；命名资源按声明引用提供给宿主。解绑保留原资源及其他引用。",
          )}
        </p>
      )}
      {!hasRenderer && (
        <p className="field-note">
          {uiText(
            "先在控制文件中添加 renderers/ 下的 HTML 文件，即可使用自定义呈现。",
          )}
        </p>
      )}
      {presentation !== undefined && (
        <>
          <label>
            {uiText("显示位置")}
            <select
              value={value.mount}
              onChange={(event) => {
                const mount = playerViewMounts.find(
                  (candidate) => candidate === event.currentTarget.value,
                );
                if (mount) update({ mount });
              }}
            >
              {playerViewMounts.map((mount) => (
                <option key={mount} value={mount}>
                  {mountLabel(mount)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {uiText("排列方式")}
            <select
              value={value.config.layout}
              onChange={(event) =>
                updateConfig({
                  layout:
                    event.currentTarget.value === "grid" ? "grid" : "stack",
                })
              }
            >
              <option value="stack">{uiText("纵向排列")}</option>
              <option value="grid">{uiText("网格")}</option>
            </select>
          </label>
          <details>
            <summary>{uiText("显示分组")}</summary>
            {value.config.groups.map((group, index) => (
              <div key={group.id}>
                <label>
                  {uiText("分组名称")}
                  <input
                    value={group.label}
                    onChange={(event) =>
                      updateConfig({
                        groups: value.config.groups.map((entry, at) =>
                          at === index
                            ? { ...entry, label: event.currentTarget.value }
                            : entry,
                        ),
                      })
                    }
                  />
                </label>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() =>
                    updateConfig({
                      groups: value.config.groups.filter(
                        (entry) => entry.id !== group.id,
                      ),
                    })
                  }
                >
                  {uiText("删除分组")}
                </button>
                {items.map(({ id, label }) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={group.itemIds.includes(id)}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        updateConfig({
                          groups: value.config.groups.map((entry, at) =>
                            at === index
                              ? {
                                  ...entry,
                                  itemIds: checked
                                    ? [
                                        ...entry.itemIds.filter(
                                          (item) => item !== id,
                                        ),
                                        id,
                                      ]
                                    : entry.itemIds.filter(
                                        (item) => item !== id,
                                      ),
                                }
                              : entry,
                          ),
                        });
                      }}
                    />
                    {label}
                  </label>
                ))}
              </div>
            ))}
            <button
              type="button"
              className="secondary-button"
              onClick={() =>
                updateConfig({
                  groups: [
                    ...value.config.groups,
                    {
                      id: `group-${browserUUID()}`,
                      label: uiText("新分组"),
                      itemIds: [],
                    },
                  ],
                })
              }
            >
              {uiText("新增分组")}
            </button>
          </details>
          {value.renderer !== undefined && (
            <>
              <label htmlFor={rendererId}>{uiText("渲染器")}</label>
              <select
                id={rendererId}
                value={value.renderer}
                onChange={(event) =>
                  update({ renderer: event.currentTarget.value })
                }
              >
                {[...new Set([value.renderer, ...rendererPaths])].map(
                  (path) => (
                    <option key={path} value={path}>
                      {path}
                    </option>
                  ),
                )}
              </select>
              <label>
                {uiText("正则资源")}
                <select
                  value={value.regex ?? ""}
                  onChange={(event) => {
                    const next = { ...value };
                    if (event.currentTarget.value)
                      next.regex = event.currentTarget.value;
                    else delete next.regex;
                    onChange(next);
                  }}
                >
                  <option value="">{uiText("无")}</option>
                  {[
                    ...new Set([
                      ...(value.regex ? [value.regex] : []),
                      ...resources.filter(
                        (path) => playerViewResourceKind(path) === "regex",
                      ),
                    ]),
                  ].map((path) => (
                    <option key={path} value={path}>
                      {path}
                    </option>
                  ))}
                </select>
              </label>
              {(["scripts", "assets"] as const)
                .filter(
                  (kind) => kind !== "scripts" || value.rendererMode === "app",
                )
                .map((kind) => (
                  <fieldset key={kind}>
                    <legend>
                      {kind === "scripts"
                        ? uiText("脚本资源")
                        : uiText("其他资源")}
                    </legend>
                    {[
                      ...new Set([
                        ...(value[kind] ?? []),
                        ...resources.filter(
                          (path) =>
                            playerViewResourceKind(path) ===
                            (kind === "scripts" ? "script" : "asset"),
                        ),
                      ]),
                    ].map((path) => (
                      <label key={path}>
                        <input
                          type="checkbox"
                          checked={value[kind]?.includes(path) ?? false}
                          onChange={(event) =>
                            toggle(kind, path, event.currentTarget.checked)
                          }
                        />
                        {path}
                      </label>
                    ))}
                  </fieldset>
                ))}
            </>
          )}
        </>
      )}
    </details>
  );
}

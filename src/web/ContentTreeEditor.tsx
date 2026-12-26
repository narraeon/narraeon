import { PackageFollowupsEditor } from "./PackageFollowupsEditor.tsx";
import { useRef, useState, type ReactNode } from "react";

import type { PreviewLocalPlayerViews } from "./PlayerViewEditor.tsx";
import type { ContentTreeFile } from "../protocol/v1.ts";
import {
  DocumentWorkbench,
  type DocumentWorkbenchIssue,
  type RevisionDocumentBase,
} from "./DocumentWorkbench.tsx";
import { uiText } from "./i18n.ts";
import type { AuthoringFileView } from "./authoring-file-list.ts";

export type ContentTreeIssue = DocumentWorkbenchIssue;

export interface ContentTreeEditorProps {
  scriptPermission?: ReactNode;
  previewPlayerViews?: PreviewLocalPlayerViews | undefined;
  permissionRevision?: number | undefined;
  mode?: "content-package" | "world-revision";
  revisionBase?: RevisionDocumentBase;
  revisionLocked?: boolean;
  files: readonly ContentTreeFile[];
  status: "usable" | "needs_repair";
  issues: readonly ContentTreeIssue[];
  dirty: boolean;
  saving?: boolean;
  /** The last save was rejected because the saved tree changed; the draft is kept. */
  conflict?: boolean;
  onFilesChange: (files: ContentTreeFile[]) => void;
  onSave: () => void;
  onLoadLatest?: () => void;
  onReset: () => void;
  onCopy: () => void;
  onExport: () => void;
  onDelete: (opener: HTMLButtonElement) => void;
  deleteDisabled?: boolean;
  title: string;
  onRename: (title: string) => void;
  selectedPath?: string;
  embedded?: boolean;
}

export function ContentFileDraftActions({
  mode,
  disabled,
  onSave,
  onReset,
}: Pick<ContentTreeEditorProps, "mode" | "onSave" | "onReset"> & {
  disabled: boolean;
}): React.JSX.Element {
  return (
    <div className="button-row">
      <button
        type="button"
        className="primary-button"
        disabled={disabled}
        onClick={onSave}
      >
        {mode === "world-revision" ? uiText("保存到修订") : uiText("整批保存")}
      </button>
      <button
        type="button"
        className="secondary-button"
        disabled={disabled}
        onClick={onReset}
      >
        {uiText("放弃未保存修改")}
      </button>
    </div>
  );
}

export function ContentTreeEditor({
  scriptPermission,
  previewPlayerViews,
  permissionRevision,
  files,
  status,
  issues,
  dirty,
  saving = false,
  conflict = false,
  revisionBase,
  revisionLocked = false,
  onFilesChange,
  onSave,
  onLoadLatest,
  onReset,
  onCopy,
  onExport,
  onDelete,
  deleteDisabled = false,
  title,
  onRename,
  fileView,
  embedded = false,
  mode = "content-package",
}: ContentTreeEditorProps & {
  fileView: AuthoringFileView;
}): React.JSX.Element {
  const permissionDisclosure = useRef<HTMLDetailsElement>(null);
  const [titleDraft, setTitleDraft] = useState(title);
  const [lastTitle, setLastTitle] = useState(title);
  if (lastTitle !== title) {
    setLastTitle(title);
    setTitleDraft(title);
  }
  return (
    <section
      className={
        embedded
          ? "panel-card content-tree-editor is-embedded"
          : "panel-card content-tree-editor"
      }
    >
      <header className="section-heading-row content-tree-heading">
        <div>
          <h3 className={embedded ? "visually-hidden" : undefined}>
            {uiText(
              mode === "content-package"
                ? "内容包当前树"
                : revisionLocked
                  ? "世界修订工作树"
                  : "世界当前文件",
            )}
          </h3>
          <details className="content-save-help">
            <summary>{uiText("保存说明")}</summary>
            <p className="field-note">
              {mode === "world-revision"
                ? revisionLocked
                  ? uiText(
                      "保存到修订后还可以回滚。应用修订后，改动才会进入当前世界。",
                    )
                  : uiText("首次编辑会锁定世界并创建修订工作树。")
                : uiText(
                    "整批保存会更新内容包。之后用这个包创建的世界会使用这些改动。",
                  )}
            </p>
          </details>
        </div>
        <div
          className="content-tree-state"
          aria-label={uiText(
            mode === "world-revision" ? "世界修订状态" : "内容包编辑状态",
          )}
        >
          <span className={`package-status ${status}`}>
            {uiText(
              mode === "world-revision" && revisionLocked
                ? "工作树："
                : "已保存版本：",
            )}
            {status === "usable" ? uiText("可用") : uiText("需要修复")}
          </span>
          <span className={dirty ? "draft-state dirty" : "visually-hidden"}>
            {dirty
              ? uiText("有未保存修改")
              : mode === "world-revision"
                ? uiText("没有未保存修改")
                : uiText("草稿与已保存版本一致")}
          </span>
        </div>
      </header>

      <div className="content-tree-tools">
        {scriptPermission && (
          <details
            className="content-permission-disclosure"
            ref={permissionDisclosure}
          >
            <summary>{uiText("内容包脚本权限")}</summary>
            {scriptPermission}
          </details>
        )}
        <PackageFollowupsEditor files={files} onChange={onFilesChange} />
      </div>

      <div className="content-save-boundary">
        <strong role="status">
          {dirty
            ? uiText("草稿尚未保存")
            : mode === "world-revision"
              ? uiText(revisionLocked ? "修订工作树已保存" : "世界当前文件")
              : uiText("当前树已保存")}
        </strong>
        <ContentFileDraftActions
          mode={mode}
          disabled={!dirty || saving}
          onSave={onSave}
          onReset={onReset}
        />
        {conflict && onLoadLatest !== undefined && (
          <div className="content-save-conflict" role="alert">
            <p>{uiText("内容包已被其他操作修改，草稿已保留，尚未保存。")}</p>
            <button type="button" disabled={saving} onClick={onLoadLatest}>
              {uiText("加载最新版本")}
            </button>
          </div>
        )}
      </div>

      <DocumentWorkbench
        previewPlayerViews={previewPlayerViews}
        permissionRevision={permissionRevision}
        onOpenScriptPermissions={
          scriptPermission === undefined
            ? undefined
            : () => {
                const details = permissionDisclosure.current;
                if (!details) return;
                details.open = true;
                details.querySelector("summary")?.focus();
              }
        }
        {...(revisionBase === undefined ? {} : { revisionBase })}
        fileView={fileView}
        workspace={{
          kind: mode,
          locked: revisionLocked,
          files,
          dirty,
          saving,
          issues,
          onFilesChange,
          onSave,
        }}
      />

      {issues.length > 0 && (
        <details className="content-package-diagnostics" open={!dirty}>
          <summary>
            {uiText("已保存版本有 {count} 项需要修复", {
              count: issues.length,
            })}
          </summary>
          {dirty && (
            <p>
              {uiText("诊断对应上一次保存；整批保存后会按新草稿重新检查。")}
            </p>
          )}
          <ul>
            {issues.map((issue, index) => (
              <li key={`${issue.code}-${issue.path}-${index}`}>
                <code>{issue.path}</code>
                <span>{issue.message}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <footer className="content-tree-actions">
        {mode === "content-package" ? (
          <details className="content-package-actions">
            <summary>{uiText("内容包操作")}</summary>
            {dirty && (
              <p>
                {uiText("请先整批保存或放弃当前草稿，再操作已保存内容包。")}
              </p>
            )}
            <label className="content-package-rename">
              <span>{uiText("内容包标题")}</span>
              <input
                value={titleDraft}
                disabled={dirty}
                maxLength={160}
                onChange={(event) => setTitleDraft(event.target.value)}
              />
            </label>
            <div className="button-row">
              <button
                type="button"
                className="secondary-button"
                disabled={
                  dirty ||
                  titleDraft.trim() === "" ||
                  titleDraft.trim() === title
                }
                onClick={() => onRename(titleDraft.trim())}
              >
                {uiText("重命名")}
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={dirty}
                onClick={onCopy}
              >
                {uiText("创建独立副本")}
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={dirty}
                onClick={onExport}
              >
                {uiText("导出 ZIP")}
              </button>
              <button
                type="button"
                className="danger-button"
                disabled={dirty || deleteDisabled}
                onClick={(event) => onDelete(event.currentTarget)}
              >
                {uiText("删除内容包")}
              </button>
            </div>
          </details>
        ) : null}
      </footer>
    </section>
  );
}

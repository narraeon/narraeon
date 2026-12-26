import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  ImageConnectionLibraryView,
  ImageRequest,
} from "../protocol/imageConnections.ts";
import {
  ConfirmationDialog,
  type ConfirmationRequest,
} from "./ConfirmationDialog.tsx";
import { ImageConnectionForm } from "./ImageConnectionForm.tsx";
import { ImageGenerationPreview } from "./ImageGenerationPreview.tsx";
import { uiText } from "./i18n.ts";
import type { RuntimeClient } from "./runtimeClient.ts";
import { SyncNotice } from "./SyncNotice.tsx";
import { failureFeedbackTone } from "./RequestOutcome.ts";
import type { FeedbackMessage } from "./DismissibleNotice.tsx";
import { useReadTarget } from "./useReadTarget.ts";
import {
  idleWorkspaceNavigation,
  type WorkspaceNavigationProtection,
} from "./WorkspaceLocation.ts";
import "./image-connections.css";

export function ImageConnectionScreen({
  client,
  onBack,
  onProtectionChange,
}: {
  client: RuntimeClient;
  onBack: () => void;
  onProtectionChange: (value: WorkspaceNavigationProtection) => void;
}): React.JSX.Element {
  const [library, setLibrary] = useState<ImageConnectionLibraryView | null>(
    null,
  );
  const [creating, setCreating] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState<FeedbackMessage | null>(null);
  const [deletion, setDeletion] = useState<ConfirmationRequest<string> | null>(
    null,
  );
  const locked = useRef(false);
  const load = useCallback(
    () =>
      client.request<ImageConnectionLibraryView>({
        type: "image.connections.read",
      }),
    [client],
  );
  const { target, syncFailed, syncError } = useReadTarget(load, setLibrary);
  useEffect(() => {
    void target.read();
  }, [target]);
  useLayoutEffect(() => {
    onProtectionChange({ dirty, busy });
  }, [dirty, busy, onProtectionChange]);
  useLayoutEffect(
    () => () => onProtectionChange(idleWorkspaceNavigation),
    [onProtectionChange],
  );

  function reset() {
    setDirty(false);
    setRevision((previous) => previous + 1);
  }
  async function change(
    request: Extract<
      ImageRequest,
      {
        type:
          | "image.connections.save"
          | "image.connections.select"
          | "image.connections.delete";
      }
    >,
  ) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const result = await target.command(() =>
        client.request<ImageConnectionLibraryView>(request),
      );
      target.accept();
      setLibrary(result);
      setCreating(false);
      reset();
      if (request.type === "image.connections.save")
        setNotice({ text: uiText("生图连接已保存。"), tone: "success" });
    } catch (reason) {
      setNotice({
        text:
          reason instanceof Error
            ? reason.message
            : uiText("保存生图设置失败。"),
        tone: failureFeedbackTone(reason),
      });
    } finally {
      setBusy(false);
      locked.current = false;
    }
  }
  const selected = library?.connections.find(
    (item) => item.connectionId === library.selectedConnectionId,
  );
  const editing = creating ? undefined : selected;
  return (
    <section
      className="model-connection-screen"
      aria-labelledby="image-settings-title"
    >
      <header className="config-header">
        <h2 id="image-settings-title">{uiText("生图连接")}</h2>
        <button type="button" className="secondary-button" onClick={onBack}>
          {uiText("返回文本模型连接")}
        </button>
      </header>
      <div className="image-settings-content">
        <SyncNotice
          failed={syncFailed}
          reason={syncError}
          onRead={() => target.recover()}
        />
        {library === null && !syncFailed && (
          <p role="status">{uiText("正在读取生图连接…")}</p>
        )}
        {library !== null && (
          <>
            {dirty && library.connections.length > 0 && (
              <p className="field-note" role="status">
                {uiText("切换、新建或删除生图连接前，请先保存或放弃当前修改。")}
              </p>
            )}
            <fieldset
              className="image-library-controls"
              disabled={busy || dirty}
            >
              {library.connections.length > 0 && (
                <>
                  <label>
                    {uiText("当前生图连接")}
                    <select
                      value={
                        creating ? "" : (library.selectedConnectionId ?? "")
                      }
                      onChange={(event) => {
                        if (event.target.value)
                          void change({
                            type: "image.connections.select",
                            connectionId: event.target.value,
                          });
                      }}
                    >
                      {(creating || !selected) && (
                        <option value="">{uiText("选择已保存连接")}</option>
                      )}
                      {library.connections.map((item) => (
                        <option
                          key={item.connectionId}
                          value={item.connectionId}
                        >
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {creating ? (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => {
                        setCreating(false);
                        reset();
                      }}
                    >
                      {uiText("返回当前连接")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => {
                        setCreating(true);
                        setNotice(null);
                        reset();
                      }}
                    >
                      {uiText("新建生图连接")}
                    </button>
                  )}
                  {editing && (
                    <button
                      type="button"
                      className="danger-button"
                      onClick={(event) =>
                        setDeletion({
                          action: editing.connectionId,
                          message: uiText("删除生图连接「{name}」？", {
                            name: editing.name,
                          }),
                          confirmLabel: uiText("删除"),
                          opener: event.currentTarget,
                        })
                      }
                    >
                      {uiText("删除生图连接")}
                    </button>
                  )}
                </>
              )}
            </fieldset>
            <div className="image-settings-grid">
              <fieldset className="image-editor panel-card" disabled={busy}>
                <ImageConnectionForm
                  key={(editing?.connectionId ?? "new") + "/" + revision}
                  connection={editing}
                  dirty={dirty}
                  onDirty={() => setDirty(true)}
                  onReset={reset}
                  onSave={(connection) =>
                    void change({ type: "image.connections.save", connection })
                  }
                />
                {notice && (
                  <p
                    className={`feedback-message feedback-${notice.tone}`}
                    role={notice.tone === "error" ? "alert" : "status"}
                  >
                    {notice.text}
                  </p>
                )}
              </fieldset>
              {editing && (
                <ImageGenerationPreview
                  key={editing.connectionId}
                  client={client}
                  connectionId={editing.connectionId}
                  disabled={busy || dirty}
                />
              )}
            </div>
          </>
        )}
      </div>
      {deletion && (
        <ConfirmationDialog
          request={deletion}
          onDecision={(confirmed) => {
            if (confirmed)
              void change({
                type: "image.connections.delete",
                connectionId: deletion.action,
              });
            setDeletion(null);
          }}
        />
      )}
    </section>
  );
}

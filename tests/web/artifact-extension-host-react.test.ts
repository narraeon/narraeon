// @vitest-environment jsdom

import { createElement } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  ArtifactExtensionHost,
  ArtifactExtensionMount,
  type FrontendArtifactProjection,
  type FrontendPlayerViewPanelProjection,
} from "../../src/web/ArtifactExtensionHost.tsx";
import { ArtifactDebugger } from "../../src/web/ArtifactDebugger.tsx";
import { setWebLocale } from "../../src/web/i18n.ts";

afterEach(() => {
  cleanup();
  setWebLocale("zh-CN");
});

function artifact(
  overrides: Partial<FrontendArtifactProjection> = {},
): FrontendArtifactProjection {
  return {
    recordId: "record-1",
    worldId: "world-1",
    operationId: "operation-1",
    playPresetId: "preset-1",
    playPresetRevision: "rev-1",
    requestId: "narrate",
    requestAttempt: 1,
    output: "panel",
    channel: "panel",
    contentType: "text/plain",
    payload: "hello",
    projection: "replace",
    save: "commit",
    sequence: 1,
    head: "head-1",
    frontend: {
      status: "ready",
      preset: { id: "preset-1", revision: "rev-1" },
      mount: "sidebar",
      regex: [],
      trustedLocalCode: false,
      fallback: "none",
    },
    ...overrides,
  };
}

function host(
  artifacts: FrontendArtifactProjection[],
  onSetComposerDraft = vi.fn(),
  interactionDisabled = false,
  onRefresh = vi.fn(),
) {
  return createElement(
    ArtifactExtensionHost,
    {
      worldId: "world-1",
      artifacts,
      playerViews: { views: [{ id: "view-1", title: "当前" }] },
      interactionDisabled,
      onSetComposerDraft,
      onRefresh,
    },
    createElement(ArtifactExtensionMount, { mount: "sidebar" }),
  );
}

describe("ArtifactExtensionHost React lifetime", () => {
  test("folds are isolated by world, mount, and each displayed record", () => {
    setWebLocale("en");
    const tree = (worldId: string, payload: string) => {
      const first = artifact({ worldId, payload, projection: "transient" });
      const second = artifact({
        ...first,
        recordId: "record-2",
        sequence: 2,
        frontend: { ...first.frontend, displayName: "Second record" },
      });
      const below = artifact({
        ...second,
        frontend: { ...second.frontend, mount: "composer_below" },
      });
      return createElement(
        ArtifactExtensionHost,
        {
          worldId,
          artifacts: [first, second, below],
          playerViews: { views: [] },
          onSetComposerDraft: vi.fn(),
          onRefresh: vi.fn(),
        },
        createElement(ArtifactExtensionMount, { mount: "sidebar" }),
        createElement(ArtifactExtensionMount, { mount: "composer_below" }),
        createElement(ArtifactExtensionMount, { mount: "debug" }),
      );
    };
    const view = render(tree("world-1", "Initial"));
    const mount = (name: string) =>
      within(
        view.container.querySelector<HTMLElement>(
          `[data-extension-mount="${name}"]`,
        )!,
      );
    const sidebar = mount("sidebar");
    const below = mount("composer_below");
    const first = sidebar.getByRole("button", { name: "panel" });
    const second = sidebar.getByRole("button", { name: "Second record" });
    const sidebarGroup = sidebar.getByRole("button", {
      name: /^Extension panels/u,
    });
    const belowGroup = below.getByRole("button", {
      name: /^Extension panels/u,
    });
    const [firstFrame, secondFrame] = sidebar.getAllByTitle("panel");
    expect(
      view.container.querySelector('[data-extension-mount="debug"]'),
    ).toBeNull();
    fireEvent.click(belowGroup);
    fireEvent.click(second);
    fireEvent.click(sidebarGroup);
    expect(firstFrame?.closest("[hidden]")).not.toBeNull();
    expect(secondFrame?.closest("[hidden]")).not.toBeNull();
    expect(
      below
        .getByRole("button", { name: "Second record" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    view.rerender(tree("world-1", "SSE update"));
    fireEvent.click(sidebarGroup);
    expect(first.getAttribute("aria-expanded")).toBe("true");
    expect(second.getAttribute("aria-expanded")).toBe("false");
    expect(sidebar.getAllByTitle("panel")).toEqual([firstFrame, secondFrame]);
    expect(firstFrame?.getAttribute("srcdoc")).toContain("SSE update");
    expect(secondFrame?.closest("[hidden]")).not.toBeNull();

    view.rerender(tree("world-2", "Another world"));
    expect(
      sidebar
        .getByRole("button", { name: "Second record" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    expect(belowGroup.getAttribute("aria-expanded")).toBe("false");
    view.rerender(tree("world-1", "Return"));
    expect(
      sidebar
        .getByRole("button", { name: "Second record" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(belowGroup.getAttribute("aria-expanded")).toBe("true");
  });

  test.each([
    ["zh-CN", "扩展卡片暂时无法渲染，已切换为纯文本显示。"],
    ["en", "Extension card unavailable; showing plain text instead."],
  ] as const)(
    "%s unavailable extension shows its original payload as plain text",
    (locale, notice) => {
      setWebLocale(locale);
      const record = artifact();
      const payload = "<strong>Original artifact</strong>";
      const diagnostic = "The frozen extension resource is invalid";
      render(
        host([
          {
            ...record,
            payload,
            contentType: "text/html",
            frontend: {
              ...record.frontend,
              status: "invalid_revision",
              fallback: "raw",
              diagnostic,
            },
          },
        ]),
      );
      const fallback = screen.getByRole("status");
      expect(fallback.querySelector("p")?.textContent).toBe(notice);
      expect(screen.getByText(diagnostic)).toBeTruthy();
      expect(fallback.querySelector("pre")?.textContent).toBe(payload);
      expect(fallback.querySelector("strong")).toBeNull();
      expect(screen.queryByTitle(record.output)).toBeNull();
    },
  );

  test("侧栏明确显示生成、更新和失败状态，失败不伪装新结果", () => {
    const tree = (
      status: "running" | "failed" | "completed",
      hasResult: boolean,
    ) =>
      createElement(
        ArtifactExtensionHost,
        {
          worldId: "world-1",
          artifacts: hasResult ? [artifact()] : [],
          playerViews: { views: [] },
          onSetComposerDraft: vi.fn(),
          onRefresh: vi.fn(),
          extensions: [
            {
              operationId: "operation-1",
              status: "running",
              completedRequests: [],
              coreCommitted: true,
              requests: [
                {
                  requestId: "narrate",
                  displayName: "状态面板",
                  mounts: ["sidebar"],
                  status,
                },
              ],
            },
          ],
        },
        createElement(ArtifactExtensionMount, { mount: "sidebar" }),
      );
    const view = render(tree("running", false));
    expect(screen.getByRole("status").textContent).toBe("状态面板 · 生成中");
    view.rerender(tree("running", true));
    expect(screen.getByRole("status").textContent).toBe("状态面板 · 更新中");
    expect(screen.getByRole("button", { name: "状态面板" })).toBeTruthy();
    view.rerender(tree("failed", true));
    expect(screen.getByRole("status").textContent).toBe("状态面板 · 生成失败");
    expect(screen.getByTitle("panel").getAttribute("srcdoc")).toContain(
      "hello",
    );
  });

  test("replace 更新同一 document iframe，append 与多 key 分离", () => {
    const first = artifact();
    const view = render(host([first]));
    const frame = screen.getByTitle("panel");
    expect(frame).toBeTruthy();
    expect(frame.getAttribute("sandbox")).toBe("");
    view.rerender(
      host([
        artifact({
          recordId: "record-2",
          payload: "updated",
          sequence: 2,
        }),
      ]),
    );
    expect(screen.getByTitle("panel")).toBe(frame);
    expect(screen.getByTitle("panel").getAttribute("srcdoc")).toContain(
      "updated",
    );

    view.rerender(
      host([
        artifact({ projection: "append" }),
        artifact({
          recordId: "record-2",
          projection: "append",
          key: "second",
          sequence: 2,
        }),
      ]),
    );
    expect(screen.getAllByTitle("panel")).toHaveLength(2);
  });

  test("app revision 改变才换 iframe，并显示本地可信标记", () => {
    const app = (revision: string) =>
      artifact({
        frontend: {
          ...artifact().frontend,
          trustedLocalCode: true,
          renderer: {
            mode: "app",
            revision,
            document: "<main>app</main>",
            scripts: [],
            assets: [],
            trustedLocalCode: true,
          },
        },
      });
    const view = render(host([app("v1")]));
    const first = screen.getByTitle("panel");
    expect(screen.getByText("本地可信代码")).toBeTruthy();
    expect(first.getAttribute("sandbox")).toBe("allow-scripts");
    view.rerender(host([app("v1")]));
    expect(screen.getByTitle("panel")).toBe(first);
    view.rerender(host([app("v2")]));
    expect(screen.getByTitle("panel")).not.toBe(first);
  });

  test("停用脚本的 raw HTML 与 renderer inline script 均留在禁脚本 sandbox", () => {
    render(
      host([
        artifact({
          contentType: "text/html",
          payload: "<script>parent.__rawEscaped = true</script>",
          frontend: {
            ...artifact().frontend,
            trustedLocalCode: false,
            renderer: {
              mode: "document",
              document:
                "<main><!-- narraeon:content --></main><script>parent.__rendererEscaped = true</script>",
              scripts: [],
              assets: [],
              trustedLocalCode: false,
            },
          },
        }),
      ]),
    );
    const frame = screen.getByTitle("panel");
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toContain("__rendererEscaped");
  });

  test("失败的扩展刷新显示在本面板，重读成功后可继续", async () => {
    const onRefresh = vi
      .fn()
      .mockRejectedValueOnce(new Error("Panel read failed"))
      .mockResolvedValue(undefined);
    render(
      host(
        [
          artifact({
            frontend: {
              ...artifact().frontend,
              trustedLocalCode: true,
              renderer: {
                mode: "app",
                revision: "v1",
                document: "<main>app</main>",
                scripts: [],
                assets: [],
                trustedLocalCode: true,
              },
            },
          }),
        ],
        vi.fn(),
        false,
        onRefresh,
      ),
    );
    const frame = screen.getByTitle<HTMLIFrameElement>("panel");
    const source = frame.getAttribute("srcdoc") ?? "";
    const instanceId = /narraeonInstance=\\?"([^"]+)\\?"/u.exec(source)?.[1];
    const nonce = /narraeonNonce=\\?"([^"]+)\\?"/u.exec(source)?.[1];
    expect(instanceId).toBeTruthy();
    expect(nonce).toBeTruthy();
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          data: {
            namespace: "narraeon.extension.v1",
            command: "panel.refresh",
            instanceId,
            nonce,
            requestId: "refresh",
          },
        }),
      );
    });
    await screen.findByText("Panel read failed");
    await act(async () => {
      screen.getByRole("button", { name: "重试" }).click();
      await Promise.resolve();
    });
    expect(onRefresh).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Panel read failed")).toBeNull();
  });

  test("bridge composer.set_draft 只接受当前 iframe 的 nonce/instance", () => {
    const onSetComposerDraft = vi.fn();
    render(
      host(
        [
          artifact({
            frontend: {
              ...artifact().frontend,
              trustedLocalCode: true,
              renderer: {
                mode: "app",
                revision: "v1",
                document: "<main>app</main>",
                scripts: [],
                assets: [],
                trustedLocalCode: true,
              },
            },
          }),
        ],
        onSetComposerDraft,
      ),
    );
    const frame = screen.getByTitle<HTMLIFrameElement>("panel");
    const source = frame.getAttribute("srcdoc") ?? "";
    const instanceId = /narraeonInstance=\\?"([^"]+)\\?"/u.exec(source)?.[1];
    const nonce = /narraeonNonce=\\?"([^"]+)\\?"/u.exec(source)?.[1];
    expect(instanceId).toBeTruthy();
    expect(nonce).toBeTruthy();
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: {
            namespace: "narraeon.extension.v1",
            command: "composer.set_draft",
            instanceId,
            nonce,
            requestId: "request-1",
            payload: { text: "wrong source" },
          },
        }),
      );
    });
    expect(onSetComposerDraft).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          data: {
            namespace: "narraeon.extension.v1",
            command: "composer.set_draft",
            instanceId,
            nonce,
            requestId: "request-2",
            payload: { text: "draft from app" },
          },
        }),
      );
    });
    expect(onSetComposerDraft).toHaveBeenCalledWith("draft from app");
    const action = {
      intent: "roleplay",
      actorRef: "@aya",
      actorName: "Aya",
      channel: "Market A",
    };
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          data: {
            namespace: "narraeon.extension.v1",
            command: "composer.set_draft",
            instanceId,
            nonce,
            requestId: "role-card",
            payload: { text: "A role card action", action },
          },
        }),
      );
    });
    expect(onSetComposerDraft).toHaveBeenLastCalledWith(
      "A role card action",
      action,
    );
    expect(onSetComposerDraft).toHaveBeenCalledTimes(2);
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          data: {
            namespace: "narraeon.extension.v1",
            command: "composer.set_draft",
            instanceId,
            nonce,
            requestId: "bad-role-card",
            payload: {
              text: "Must not replace the draft",
              action: { intent: "observe", actorName: "Aya" },
            },
          },
        }),
      );
    });
    expect(onSetComposerDraft).toHaveBeenCalledTimes(2);

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          data: {
            namespace: "narraeon.extension.v1",
            command: "panel.close",
            instanceId,
            nonce,
            requestId: "request-3",
          },
        }),
      );
    });
    const recovery = screen.getByRole("button", { name: "恢复此扩展" });
    expect(recovery).toBeTruthy();
    act(() => recovery.click());
    expect(screen.getByTitle("panel")).toBeTruthy();
  });

  test("通用 bridge 在交互禁用时权威拒绝草稿并保留 response envelope", () => {
    const onSetComposerDraft = vi.fn();
    render(
      host(
        [
          artifact({
            frontend: {
              ...artifact().frontend,
              trustedLocalCode: true,
              renderer: {
                mode: "app",
                revision: "v1",
                document: "<main>app</main>",
                scripts: [],
                assets: [],
                trustedLocalCode: true,
              },
            },
          }),
        ],
        onSetComposerDraft,
        true,
      ),
    );
    const frame = screen.getByTitle<HTMLIFrameElement>("panel");
    const source = frame.getAttribute("srcdoc") ?? "";
    const instanceId = /narraeonInstance=\\?"([^"]+)\\?"/u.exec(source)?.[1];
    const nonce = /narraeonNonce=\\?"([^"]+)\\?"/u.exec(source)?.[1];
    expect(instanceId).toBeTruthy();
    expect(nonce).toBeTruthy();
    const child = frame.contentWindow;
    if (child === null) throw new Error("The test iframe has no contentWindow");
    const postMessage = vi.spyOn(child, "postMessage");
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: child,
          data: {
            namespace: "narraeon.extension.v1",
            command: "composer.set_draft",
            instanceId,
            nonce,
            requestId: "disabled-request",
            payload: { text: "不应写入" },
          },
        }),
      );
    });
    expect(onSetComposerDraft).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: "narraeon.extension.v1",
        type: "bridge.response",
        requestId: "disabled-request",
        instanceId,
        nonce,
        ok: false,
        error: "当前调用链正在提交，暂不能修改草稿",
      }),
      "*",
    );
  });

  test("扩展状态摘要无 raw 记录时仍显示核心提交与冷恢复状态", () => {
    render(
      createElement(ArtifactDebugger, {
        records: [],
        extensions: [
          {
            operationId: "operation-failed-before-emit",
            status: "failed",
            message: "扩展首个请求失败",
            completedRequests: [],
            coreCommitted: true,
            head: "commit:1",
          },
        ],
      }),
    );
    expect(screen.getByTestId("artifact-extension-statuses")).toBeTruthy();
    expect(screen.getByText("核心已提交")).toBeTruthy();
    expect(screen.getByText("扩展首个请求失败")).toBeTruthy();
  });

  test.each([
    {
      locale: "zh-CN",
      regionName: "玩家视图面板诊断",
      head: "已提交玩家视图投影 · head：commit:1",
      source: "玩家视图 ID：status · 当前编排方案：preset-1/rev-1",
    },
    {
      locale: "en",
      regionName: "Player-view panel diagnostics",
      head: "Committed player-view projection · head: commit:1",
      source: "Player view ID: status · Active orchestration: preset-1/rev-1",
    },
  ] as const)(
    "玩家视图面板调试区显示对应 app bridge 事件 ($locale)",
    ({ locale, regionName, head, source }) => {
      setWebLocale(locale);
      const panel: FrontendPlayerViewPanelProjection = {
        panelId: "status-panel",
        worldId: "world-1",
        preset: { id: "preset-1", revision: "rev-1" },
        lifecycle: "current_preset",
        source: { kind: "player_view", viewId: "status" },
        authority: "committed_player_view_projection",
        head: "commit:1",
        channel: "player.view.current",
        key: "current",
        contentType: "application/json",
        payload: {
          viewId: "status",
          items: [{ id: "clothes", value: "白色" }],
        },
        projection: "upsert",
        diagnostics: [],
        frontend: artifact().frontend,
      };
      render(
        createElement(ArtifactDebugger, {
          records: [],
          playerViewPanels: [panel],
          bridgeEvents: {
            "player-view:status-panel": ["bridge.ready", "diagnostic"],
          },
        }),
      );
      const debugPanel = within(
        screen.getByRole("region", { name: regionName }),
      );
      expect(debugPanel.getByText(head)).toBeTruthy();
      expect(debugPanel.getByText(source)).toBeTruthy();
      expect(
        debugPanel.getByText(/\b2\b/u, { selector: "summary" }),
      ).toBeTruthy();
      expect(debugPanel.getByText("bridge.ready")).toBeTruthy();
      expect(debugPanel.getByText("diagnostic")).toBeTruthy();
    },
  );
});

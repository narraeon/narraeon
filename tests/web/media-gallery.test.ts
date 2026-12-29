// @vitest-environment jsdom
import { createElement } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { MediaAssetView } from "../../src/protocol/media.ts";

import type { V1Request } from "../../src/protocol/v1.ts";
import {
  MediaWorkspaceProvider,
  MediaGalleryButton,
  useMediaLibrary,
  useMediaWorkspace,
} from "../../src/web/MediaWorkspace.tsx";
import { RuntimeClient } from "../../src/web/runtimeClient.ts";
import { setWebLocale } from "../../src/web/i18n.ts";
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jp1sAAAAASUVORK5CYII=";

beforeEach(() => setWebLocale("zh-CN"));
afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

function fixture(
  override?: (input: V1Request) => unknown,
  generationStatus:
    "running" | "failed" | "succeeded" | "not_recorded" = "succeeded",
) {
  const client = new RuntimeClient();
  const owners = new Map<string, MediaAssetView[]>();
  const get = (id: string) => owners.get(id) ?? [];
  const accept = (owner: string, asset: MediaAssetView) => {
    owners.set(owner, [
      ...get(owner).filter((item) => item.id !== asset.id),
      asset,
    ]);
    return asset;
  };
  const ready = (
    owner: string,
    base: { id: string; ref: string; title: string; description: string },
  ): MediaAssetView => ({
    ...base,
    state: "ready",
    retired: false,
    blobId: "a".repeat(64),
    width: 1,
    height: 1,
    byteLength: 69,
    mediaType: "image/png",
    assetUrl: "/api/runtime/v1/media/package/" + owner + "/" + base.id,
  });
  const request = vi
    .spyOn(client, "request")
    .mockImplementation(async (input: V1Request) => {
      await Promise.resolve();
      const result = override?.(input);
      if (result !== undefined) return result;
      if (input.type === "media.list")
        return { assets: get(input.owner.id), visualStyle: "暮色水彩" };
      if (input.type === "media.suggest")
        return {
          prompt: "暮色中的渡口",
          title: "暮色渡口",
          description: "暮色河流",
        };
      if (input.type === "image.connections.read")
        return {
          selectedConnectionId: "selected",
          connections: [{ connectionId: "selected", name: "测试图像连接" }],
        };
      if (input.type === "media.add" || input.type === "media.propose") {
        const id = "image-" + get(input.owner.id).length;
        const base = {
          id,
          ref: id,
          title: input.title,
          description: input.description ?? "",
        };
        return accept(
          input.owner.id,
          input.type === "media.add"
            ? ready(input.owner.id, base)
            : {
                ...base,
                state: "planned",
                retired: false,
                prompt: input.prompt,
              },
        );
      }
      if (input.type === "media.generate.start") {
        const asset = get(input.owner.id).find(
          (asset) => asset.id === input.id,
        );
        if (asset?.state !== "planned") throw new Error("No plan");
        return accept(input.owner.id, {
          ...asset,
          generation: {
            operationId: input.operationId,
            connectionId: input.connectionId,
            prompt: input.prompt,
            status: generationStatus,
            ...(generationStatus === "failed"
              ? { error: "The image exceeds the 32 MiB limit." }
              : {}),
          },
        });
      }
      if (
        input.type === "media.generate.finish" ||
        input.type === "media.fill"
      ) {
        const asset = get(input.owner.id).find((item) => item.id === input.id);
        if (!asset) throw new Error("No plan");
        return accept(
          input.owner.id,
          ready(input.owner.id, {
            id: asset.id,
            ref: asset.ref,
            title: asset.title,
            description: asset.description,
          }),
        );
      }
      if (input.type === "media.update") {
        const asset = get(input.owner.id).find(
          (asset) => asset.id === input.id,
        )!;
        return accept(input.owner.id, {
          ...asset,
          retired: input.retired ?? asset.retired,
          title: input.title ?? asset.title,
        });
      }
      throw new Error("Unexpected request " + input.type);
    });
  function complete(owner: string) {
    const asset = get(owner).find((item) => item.state === "planned");
    if (asset?.state !== "planned" || !asset.generation)
      throw new Error("No plan generation");
    accept(owner, {
      ...asset,
      generation: { ...asset.generation, status: "succeeded" },
    });
  }
  return { client, request, complete };
}

function mount(
  client: RuntimeClient,
  id = "package-a",
  modelConfigured = true,
) {
  return render(
    createElement(MediaWorkspaceProvider, {
      client,
      owner: { kind: "package", id },
      modelConfigured,
      onConfigureImages: () => undefined,
      children: createElement(MediaGalleryButton),
    }),
  );
}
async function open() {
  fireEvent.click(screen.getByRole("button", { name: "图片库" }));
  const dialog = within(await screen.findByRole("dialog", { name: "图片库" }));
  await waitFor(() =>
    expect(
      dialog.getByRole<HTMLButtonElement>("button", {
        name: "生成图片",
      }).disabled,
    ).toBe(false),
  );
  return dialog;
}
async function generation(dialog: Awaited<ReturnType<typeof open>>) {
  if (!dialog.queryByRole("textbox", { name: "图片描述" }))
    fireEvent.click(dialog.getByRole("button", { name: "生成图片" }));
  await dialog.findByText("生图连接：测试图像连接");
}

test("suggests all three editable metadata fields, then generates separate reusable assets only on confirmation", async () => {
  const { client, request } = fixture();
  mount(client);
  expect(request).not.toHaveBeenCalled();
  const dialog = await open();
  await generation(dialog);
  fireEvent.click(dialog.getByRole("button", { name: "用文字模型拟写描述" }));
  await dialog.findByDisplayValue("暮色中的渡口");
  expect(dialog.getByDisplayValue("暮色渡口")).toBeTruthy();
  expect(dialog.getByDisplayValue("暮色河流")).toBeTruthy();
  expect(request).toHaveBeenCalledWith({
    type: "media.suggest",
    owner: { kind: "package", id: "package-a" },
  });
  expect(
    request.mock.calls.some(([input]) => input.type === "media.generate.start"),
  ).toBe(false);
  for (const title of ["晚风", "晴空"]) {
    await generation(dialog);
    fireEvent.change(dialog.getByRole("textbox", { name: "图片描述" }), {
      target: { value: title + "下的渡口" },
    });
    fireEvent.change(dialog.getByRole("textbox", { name: "图片名称" }), {
      target: { value: title },
    });
    fireEvent.click(dialog.getByRole("button", { name: "生成一张图" }));
    await dialog.findByRole("img", { name: title });
    fireEvent.click(dialog.getByRole("button", { name: "全部图片" }));
  }
  expect(
    request.mock.calls
      .map(([input]) => input)
      .filter((input) => input.type === "media.generate.start"),
  ).toMatchObject([
    {
      connectionId: "selected",
      prompt: "晚风下的渡口\n\n视觉画风说明: 暮色水彩",
    },
    {
      connectionId: "selected",
      prompt: "晴空下的渡口\n\n视觉画风说明: 暮色水彩",
    },
  ]);
  expect(
    request.mock.calls.filter(([input]) => input.type === "media.propose"),
  ).toHaveLength(2);
  expect(
    request.mock.calls.filter(
      ([input]) => input.type === "media.generate.finish",
    ),
  ).toHaveLength(2);
  const row = within(dialog.getByRole("img", { name: "晚风" }).closest("li")!);
  fireEvent.click(row.getByRole("button", { name: "退役" }));
  await waitFor(() =>
    expect(dialog.queryByRole("img", { name: "晚风" })).toBeNull(),
  );
  fireEvent.click(dialog.getByRole("checkbox", { name: "含退役图片" }));
  const retired = within(
    (await dialog.findByRole("img", { name: "晚风" })).closest("li")!,
  );
  await retired.findByText("已退役");
  fireEvent.click(retired.getByRole("button", { name: "重新启用" }));
  await waitFor(() => expect(retired.queryByText("已退役")).toBeNull());
});

test("reopening a running planned asset recovers original result without paid resubmit or cross-package lookup", async () => {
  const { client, request, complete } = fixture(undefined, "running");
  const initial = mount(client);
  let dialog = await open();
  await generation(dialog);
  fireEvent.change(dialog.getByRole("textbox", { name: "图片描述" }), {
    target: { value: "雨中旧车站" },
  });
  fireEvent.change(dialog.getByRole("textbox", { name: "图片名称" }), {
    target: { value: "旧车站" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "生成一张图" }));
  await dialog.findByText("正在生成图片…");
  initial.unmount();
  const reopened = mount(client);
  dialog = await open();
  complete("package-a");
  // The status is reloaded from the durable planned entry; the local finish
  // does not dispatch a second provider request.
  await dialog.findByRole("img", { name: "旧车站" }, { timeout: 4000 });
  expect(
    request.mock.calls.filter(
      ([input]) => input.type === "media.generate.start",
    ),
  ).toHaveLength(1);
  expect(
    request.mock.calls.filter(
      ([input]) => input.type === "media.generate.finish",
    ),
  ).toHaveLength(1);
  reopened.unmount();
  mount(client, "package-b");
  dialog = await open();
  await generation(dialog);
  expect(
    dialog.getByRole<HTMLTextAreaElement>("textbox", { name: "图片描述" })
      .value,
  ).toBe("");
  expect(dialog.queryByText("旧车站")).toBeNull();
});

test("failed upload retains the selected file and edited name, retry does not call any model", async () => {
  let full = true;
  const { client, request } = fixture((input) => {
    if (input.type === "media.add" && full) throw new Error("容量已满");
  });
  mount(client, "package-c", false);
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "从本机上传图片" }));
  fireEvent.change(dialog.getByLabelText("从本机上传图片"), {
    target: {
      files: [
        new File(
          [Uint8Array.from(atob(png), (c) => c.charCodeAt(0))],
          "渡口.png",
          { type: "image/png" },
        ),
      ],
    },
  });
  const title = await dialog.findByRole("textbox", { name: "图片名称" });
  fireEvent.change(title, { target: { value: "Waterfront" } });
  fireEvent.click(dialog.getByRole("button", { name: "加入图片库" }));
  await dialog.findByRole("alert");
  expect(dialog.getByDisplayValue("Waterfront")).toBeTruthy();
  full = false;
  fireEvent.click(dialog.getByRole("button", { name: "加入图片库" }));
  await dialog.findByRole("img", { name: "Waterfront" });
  expect(request).toHaveBeenCalledWith({
    type: "media.add",
    owner: { kind: "package", id: "package-c" },
    title: "Waterfront",
    description: "",
    source: { kind: "upload", base64: png },
  });
  expect(
    request.mock.calls.some(
      ([input]) =>
        input.type === "media.generate.start" || input.type === "media.suggest",
    ),
  ).toBe(false);
});

test("failed generation retains the same planned reference and an explicit retry replaces only the attempt", async () => {
  const { client, request } = fixture(undefined, "failed");
  mount(client);
  const dialog = await open();
  await generation(dialog);
  fireEvent.change(dialog.getByRole("textbox", { name: "图片描述" }), {
    target: { value: "傍晚的街道" },
  });
  fireEvent.change(dialog.getByRole("textbox", { name: "图片名称" }), {
    target: { value: "街道" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "生成一张图" }));
  await dialog.findByText("本次生图失败。");
  expect(dialog.getByText("图片超过 32 MiB 上限。")).toBeTruthy();
  expect(dialog.getByDisplayValue(/傍晚的街道/u)).toBeTruthy();
  expect(dialog.queryByRole("img", { name: "街道" })).toBeNull();
  const first = request.mock.calls
    .map(([input]) => input)
    .find((input) => input.type === "media.generate.start")!;
  fireEvent.click(dialog.getByRole("button", { name: "重新生成" }));
  await waitFor(() =>
    expect(
      request.mock.calls.filter(
        ([input]) => input.type === "media.generate.start",
      ),
    ).toHaveLength(2),
  );
  expect(
    request.mock.calls
      .map(([input]) => input)
      .filter((input) => input.type === "media.generate.start")[1],
  ).toMatchObject({ id: first.id, replaceOperationId: first.operationId });
  expect(
    request.mock.calls.filter(([input]) => input.type === "media.propose"),
  ).toHaveLength(1);
  expect(request.mock.calls.some(([input]) => input.type === "media.add")).toBe(
    false,
  );
});

test("durable owner observation refreshes a loaded library without local mutation or polling", async () => {
  const { client, request } = fixture(undefined, "running");
  const owner = { kind: "package", id: "observed" } as const;
  const plan = await client.request<MediaAssetView>({
    type: "media.propose",
    owner,
    title: "Observed",
    description: "",
    prompt: "Scene",
  });
  await client.request({
    type: "media.generate.start",
    owner,
    id: plan.id,
    operationId: "operation",
    connectionId: "selected",
    prompt: "Scene",
  });
  function Observer() {
    const library = useMediaLibrary();
    const workspace = useMediaWorkspace();
    return createElement(
      "output",
      {},
      `${library?.assets[0]?.state ?? "loading"}:${workspace?.localRevision}`,
    );
  }
  const page = (stamp: string | undefined) =>
    createElement(MediaWorkspaceProvider, {
      client,
      owner,
      modelConfigured: true,
      observationStamp: stamp,
      onConfigureImages: () => undefined,
      children: createElement(Observer),
    });
  const mounted = render(page("owner:1"));
  await screen.findByText("planned:0");
  await client.request({
    type: "media.generate.finish",
    owner,
    id: plan.id,
    operationId: "operation",
  });
  mounted.rerender(page(undefined)); // temporary observation gap must retain the last stamp
  mounted.rerender(page("owner:2"));
  await screen.findByText("ready:0");
  const reads = request.mock.calls.filter(
    ([input]) => input.type === "media.list",
  ).length;
  mounted.rerender(page("owner:2"));
  expect(
    request.mock.calls.filter(([input]) => input.type === "media.list"),
  ).toHaveLength(reads);
});

test("picker generate-and-select picks the same planned identity even while generation is pending", async () => {
  const { client, request } = fixture(undefined, "running");
  const picked = vi.fn();
  function Picker() {
    const workspace = useMediaWorkspace();
    return createElement(
      "button",
      { onClick: () => workspace?.open({ onPick: picked }) },
      "Pick media",
    );
  }
  render(
    createElement(MediaWorkspaceProvider, {
      client,
      owner: { kind: "package", id: "picker" },
      modelConfigured: true,
      onConfigureImages: () => undefined,
      children: createElement(Picker),
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Pick media" }));
  const dialog = within(
    await screen.findByRole("dialog", { name: "选择图片" }),
  );
  const newImage = await dialog.findByRole("button", { name: "生成图片" });
  await waitFor(() =>
    expect((newImage as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(newImage);
  await dialog.findByText("生图连接：测试图像连接");
  fireEvent.change(dialog.getByRole("textbox", { name: "图片描述" }), {
    target: { value: "Scene" },
  });
  fireEvent.change(dialog.getByRole("textbox", { name: "图片名称" }), {
    target: { value: "Image" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "生成并选用" }));
  await waitFor(() =>
    expect(picked).toHaveBeenCalledWith(
      expect.objectContaining({ id: "image-0", state: "planned" }),
    ),
  );
  expect(
    request.mock.calls.filter(
      ([input]) => input.type === "media.generate.start",
    ),
  ).toHaveLength(1);
});

test("an unrecorded generation can be edited and explicitly started with the current connection", async () => {
  let selected = "old";
  const { client, request } = fixture((input) => {
    if (input.type === "image.connections.read")
      return {
        selectedConnectionId: selected,
        connections: [
          {
            connectionId: selected,
            name: selected === "old" ? "原连接" : "新连接",
          },
        ],
      };
  }, "not_recorded");
  const owner = { kind: "package", id: "package-a" } as const;
  const plan = await client.request<MediaAssetView>({
    type: "media.propose",
    owner,
    title: "雨中的街道",
    description: "",
    prompt: "原描述",
  });
  await client.request({
    type: "media.generate.start",
    owner,
    id: plan.id,
    operationId: "previous",
    connectionId: selected,
    prompt: "原描述",
  });
  request.mockClear();
  selected = "new";
  mount(client);
  const dialog = await open();
  fireEvent.click(await dialog.findByRole("button", { name: "待生成" }));
  await dialog.findByText("上次生图尚未发出。现在生成可能计费。");
  await dialog.findByText("生图连接：新连接");
  expect(dialog.queryByRole("button", { name: "查询原任务" })).toBeNull();
  const prompt = dialog.getByRole<HTMLTextAreaElement>("textbox", {
    name: "图片描述",
  });
  expect(prompt.disabled).toBe(false);
  expect(prompt.value).toBe("原描述");
  fireEvent.change(prompt, { target: { value: "新的描述" } });
  expect(
    request.mock.calls.some(
      ([input]) =>
        input.type === "media.generate.start" ||
        input.type === "media.generate.resume",
    ),
  ).toBe(false);
  fireEvent.click(dialog.getByRole("button", { name: "生成一张图" }));
  await waitFor(() =>
    expect(
      request.mock.calls.filter(
        ([input]) => input.type === "media.generate.start",
      ),
    ).toHaveLength(1),
  );
  const [start] = request.mock.calls
    .map(([input]) => input)
    .filter((input) => input.type === "media.generate.start");
  expect(start).toMatchObject({
    owner,
    id: plan.id,
    connectionId: "new",
    prompt: "新的描述",
    replaceOperationId: "previous",
  });
  expect(start!.operationId).not.toBe("previous");
  expect(
    request.mock.calls.some(
      ([input]) =>
        input.type === "media.generate.resume" ||
        input.type === "media.propose",
    ),
  ).toBe(false);
});

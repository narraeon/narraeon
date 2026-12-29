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
import type { ImageOperationView } from "../../src/protocol/imageConnections.ts";
import type { V1Request } from "../../src/protocol/v1.ts";
import {
  MediaWorkspaceProvider,
  MediaGalleryButton,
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

function fixture(override?: (input: V1Request) => unknown) {
  const client = new RuntimeClient();
  const operations = new Map<string, ImageOperationView>();
  let assets: MediaAssetView[] = [];
  const request = vi
    .spyOn(client, "request")
    .mockImplementation(async (input: V1Request) => {
      await Promise.resolve();
      const result = override?.(input);
      if (result !== undefined) return result;
        if(input.type===)
          return { assets, visualStyle: "暮色水彩" };
        if(input.type===)
          return { prompt: "暮色中的渡口" };
        if(input.type===)
          return {
            selectedConnectionId: "selected",
            connections: [{ connectionId: "selected", name: "测试图像连接" }],
          };
        if(input.type===)
          return operations.get(input.operationId) ?? null;
        if(input.type===){
          const result: ImageOperationView = {
            operationId: input.operationId,
            connectionId: input.connectionId,
            prompt: input.prompt,
            status: "succeeded",
            assetUrl: "/images/" + input.operationId,
          };
          operations.set(result.operationId, result);
          return result;
        }
        if(input.type===){
          const id = "image-" + assets.length;
          const asset: MediaAssetView = {
            id,
            ref: id,
            title: input.title,
            description: input.description ?? "",
            blobId: "a".repeat(64),
            width: 1,
            height: 1,
            byteLength: 69,
            mediaType: "image/png",
            retired: false,
            assetUrl:
              "/api/runtime/v1/media/package/" + input.owner.id + "/" + id,
          };
          assets = [...assets, asset];
          return asset;
        }
        if(input.type===){
          const asset = assets.find((asset) => asset.id === input.id)!;
          const next = {
            ...asset,
            retired: input.retired ?? asset.retired,
            title: input.title ?? asset.title,
          };
          assets = assets.map((asset) =>
            asset.id === input.id ? next : asset,
          );
          return next;
        }
        throw new Error("Unexpected request " + input.type);
    });
  return { client, request, operations };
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
      dialog.getByRole<HTMLButtonElement>("button",{
          name:"生成图片"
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

test("draft prompt, explicitly generate separate assets, retire without destroying history and restore", async () => {
  const { client, request } = fixture();
  mount(client);
  expect(request).not.toHaveBeenCalled();
  const dialog = await open();
  await generation(dialog);
  fireEvent.click(dialog.getByRole("button", { name: "用文字模型拟写描述" }));
  await dialog.findByDisplayValue("暮色中的渡口");
  expect(request).toHaveBeenCalledWith({
    type: "media.suggest",
    owner: { kind: "package", id: "package-a" },
  });
  expect(
    request.mock.calls.some(([input]) => input.type === "image.generate"),
  ).toBe(false);
  for (const title of ["晚风", "晴空"]) {
    await generation(dialog);
    fireEvent.change(dialog.getByRole("textbox", { name: "图片描述" }), {
      target: { value: title + "下的渡口" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "生成一张图" }));
    const name = await dialog.findByRole("textbox", { name: "图片名称" });
    fireEvent.change(name, { target: { value: title } });
    fireEvent.click(dialog.getByRole("button", { name: "加入图片库" }));
    await dialog.findByRole("img", { name: title });
  }
  expect(
    request.mock.calls
      .map(([input]) => input)
      .filter((input) => input.type === "image.generate"),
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
  const image = dialog.getByRole("img", { name: "晚风" });
  const row = within(image.closest("li")!);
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

test("reopening lost generation receipt recovers original result without paid resubmit or cross-package lookup", async () => {
  const receipt = Promise.withResolvers<ImageOperationView>();
  let stored: ImageOperationView | null = null;
  const { client, request } = fixture((input) => {
    if (input.type === "image.generate") {
      stored = {
        operationId: input.operationId,
        connectionId: input.connectionId,
        prompt: input.prompt,
        status: "running",
      };
      return receipt.promise;
    }
    if (input.type === "image.operation.read") return stored;
  });
  const initial = mount(client);
  let dialog = await open();
  await generation(dialog);
  fireEvent.change(dialog.getByRole("textbox", { name: "图片描述" }), {
    target: { value: "雨中旧车站" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "生成一张图" }));
  await waitFor(() => expect(stored).not.toBeNull());
  initial.unmount();
  const reopened = mount(client);
  dialog = await open();
  await dialog.findByText("正在生成图片…");
  expect(dialog.getByDisplayValue("雨中旧车站")).toBeTruthy();
  const operation = request.mock.calls
    .map(([input]) => input)
    .find((input) => input.type === "image.generate");
  if (!operation) throw new Error("missing initial operation");
  stored = {
    operationId: operation.operationId,
    connectionId: operation.connectionId,
    prompt: operation.prompt,
    status: "succeeded",
    assetUrl: "/saved/paid-image.png",
  };
  receipt.resolve(stored);
  const title = await dialog.findByRole(
    "textbox",
    { name: "图片名称" },
    { timeout: 3500 },
  );
  fireEvent.change(title, { target: { value: "旧车站" } });
  fireEvent.click(dialog.getByRole("button", { name: "加入图片库" }));
  await dialog.findByRole("img", { name: "旧车站" });
  expect(request).toHaveBeenCalledWith({
    type: "media.add",
    owner: { kind: "package", id: "package-a" },
    title: "旧车站",
    description: "",
    source: { kind: "generated", operationId: operation.operationId },
  });
  expect(
    request.mock.calls.filter(([input]) => input.type === "image.generate"),
  ).toHaveLength(1);
  reopened.unmount();
  const reads = request.mock.calls.filter(
    ([input]) => input.type === "image.operation.read",
  ).length;
  mount(client, "package-b");
  dialog = await open();
  await generation(dialog);
  expect(
    dialog.getByRole<HTMLTextAreaElement>("textbox", { name: "图片描述" })
      .value,
  ).toBe("");
  expect(
    request.mock.calls.filter(
      ([input]) => input.type === "image.operation.read",
    ),
  ).toHaveLength(reads);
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
        input.type === "image.generate" || input.type === "media.suggest",
    ),
  ).toBe(false);
});

test("a failed generation retains editable prompt and never creates a media record", async () => {
  const { client, request } = fixture((input) => {
    if (input.type === "image.generate")
      return {
        operationId: input.operationId,
        connectionId: input.connectionId,
        prompt: input.prompt,
        status: "failed",
        error: "The image exceeds the 32 MiB limit.",
      };
  });
  mount(client);
  const dialog = await open();
  await generation(dialog);
  fireEvent.change(dialog.getByRole("textbox", { name: "图片描述" }), {
    target: { value: "傍晚的街道" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "生成一张图" }));
  expect((await dialog.findByRole("alert")).textContent).toBe(
    "图片超过 32 MiB 上限。",
  );
  expect(dialog.getByDisplayValue("傍晚的街道")).toBeTruthy();
  expect(dialog.queryByRole("button", { name: "加入图片库" })).toBeNull();
  expect(request.mock.calls.some(([input]) => input.type === "media.add")).toBe(
    false,
  );
});

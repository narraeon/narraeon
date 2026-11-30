// @vitest-environment jsdom
import { createElement } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { BackgroundImageView } from "../../src/protocol/backgrounds.ts";
import type { ImageOperationView } from "../../src/protocol/imageConnections.ts";
import type { V1Request } from "../../src/protocol/v1.ts";
import { PackageBackgrounds } from "../../src/web/PackageBackgrounds.tsx";
import {
  RuntimeClient,
  RuntimeRequestError,
} from "../../src/web/runtimeClient.ts";
import { setWebLocale } from "../../src/web/i18n.ts";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jp1sAAAAASUVORK5CYII=";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

function fixture(override?: (request: V1Request) => unknown) {
  const client = new RuntimeClient();
  let images: BackgroundImageView[] = [];
  const operations = new Map<string, ImageOperationView>();
  const request = vi
    .spyOn(client, "request")
    .mockImplementation(async (input: V1Request) => {
      await Promise.resolve();
      const result = override?.(input);
      if (result !== undefined) return result;
      if (input.type === "image.connections.read")
        return {
          selectedConnectionId: "selected",
          connections: [{ connectionId: "selected", name: "测试图像连接" }],
        };
      if (input.type === "content.backgrounds.list") return images;
      if (input.type === "content.backgrounds.suggest")
        return { prompt: "暮色中的渡口" };
      if (input.type === "image.generate") {
        const operation: ImageOperationView = {
          operationId: input.operationId,
          connectionId: input.connectionId,
          prompt: input.prompt,
          status: "succeeded",
          assetUrl: `/images/${input.operationId}`,
        };
        operations.set(operation.operationId, operation);
        return operation;
      }
      if (input.type === "image.operation.read")
        return operations.get(input.operationId) ?? null;
      if (input.type === "content.backgrounds.add") {
        const id = "background-" + images.length.toString();
        images = [
          ...images,
          { id, title: input.title, assetUrl: `/backgrounds/${id}` },
        ];
        return images;
      }
      if (input.type === "content.backgrounds.remove") {
        images = images.filter((item) => item.id !== input.id);
        return images;
      }
      throw new Error("Unexpected request " + input.type);
    });
  return { client, request, operations };
}

function mount(
  client: RuntimeClient,
  packageId = "package-a",
  modelConfigured = true,
) {
  return render(
    createElement(PackageBackgrounds, {
      client,
      packageId,
      modelConfigured,
      opening: "你看见水面泛起微光。",
    }),
  );
}

async function open() {
  fireEvent.click(screen.getByRole("button", { name: "游玩背景" }));
  await screen.findByText("生图连接：测试图像连接");
  return within(screen.getByRole("dialog", { name: "游玩背景" }));
}

test("draft with the package model, edit and explicitly generate two separate package backgrounds", async () => {
  const { client, request } = fixture();
  mount(client);
  expect(request).not.toHaveBeenCalled();
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "用文字模型拟写描述" }));
  await dialog.findByDisplayValue("暮色中的渡口");
  expect(request).toHaveBeenCalledWith({
    type: "content.backgrounds.suggest",
    packageId: "package-a",
  });
  expect(
    request.mock.calls.some(([input]) => input.type === "image.generate"),
  ).toBe(false);
  for (const name of ["晚风", "晴空"]) {
    const prompt = name + "下的渡口";
    fireEvent.change(dialog.getByRole("textbox", { name: "图片描述" }), {
      target: { value: prompt },
    });
    fireEvent.click(dialog.getByRole("button", { name: "生成一张图" }));
    await dialog.findByRole("img", { name: prompt });
    expect(dialog.getByText("你看见水面泛起微光。")).toBeTruthy();
    fireEvent.change(dialog.getByRole("textbox", { name: "背景名称" }), {
      target: { value: name },
    });
    fireEvent.click(dialog.getByRole("button", { name: "加入内容包" }));
    await within(dialog.getByRole("region", { name: "包里的背景" })).findByRole(
      "img",
      { name },
    );
  }
  expect(
    request.mock.calls
      .map(([input]) => input)
      .filter((input) => input.type === "image.generate"),
  ).toMatchObject([
    { connectionId: "selected", prompt: "晚风下的渡口" },
    { connectionId: "selected", prompt: "晴空下的渡口" },
  ]);
  expect(dialog.getByRole("img", { name: "晚风" })).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "移除背景 晚风" }));
  fireEvent.click(
    within(
      screen.getByRole("dialog", { name: "从内容包移除「晚风」？" }),
    ).getByRole("button", { name: "取消" }),
  );
  expect(
    request.mock.calls.some(
      ([input]) => input.type === "content.backgrounds.remove",
    ),
  ).toBe(false);
  fireEvent.click(dialog.getByRole("button", { name: "移除背景 晚风" }));
  fireEvent.click(
    within(
      screen.getByRole("dialog", { name: "从内容包移除「晚风」？" }),
    ).getByRole("button", { name: "移除" }),
  );
  await waitFor(() =>
    expect(dialog.queryByRole("img", { name: "晚风" })).toBeNull(),
  );
  expect(dialog.getByRole("img", { name: "晴空" })).toBeTruthy();
});

test("reopening during an unacknowledged submission recovers the original result without another submit or cross-package lookup", async () => {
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
    if (
      input.type === "image.operation.read" &&
      stored?.operationId === input.operationId
    )
      return stored;
  });
  const original = mount(client);
  let dialog = await open();
  fireEvent.change(dialog.getByRole("textbox", { name: "图片描述" }), {
    target: { value: "雨中的旧车站" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "生成一张图" }));
  await waitFor(() => expect(stored).not.toBeNull());
  original.unmount();

  const next = mount(client);
  dialog = await open();
  await dialog.findByText("正在生成图片…");
  expect(dialog.getByDisplayValue("雨中的旧车站")).toBeTruthy();
  const operation = request.mock.calls
    .map(([input]) => input)
    .find((input) => input.type === "image.generate");
  if (!operation) throw new Error("Expected a generation request");
  stored = {
    operationId: operation.operationId,
    connectionId: operation.connectionId,
    prompt: operation.prompt,
    status: "succeeded",
    assetUrl: "/saved/paid-image.png",
  };
  receipt.resolve(stored);
  await dialog.findByRole("img", { name: "雨中的旧车站" }, { timeout: 3500 });
  fireEvent.click(dialog.getByRole("button", { name: "加入内容包" }));
  await dialog.findByText("背景已加入内容包。");
  expect(request).toHaveBeenCalledWith({
    type: "content.backgrounds.add",
    packageId: "package-a",
    title: "雨中的旧车站",
    source: { kind: "generated", operationId: operation.operationId },
  });
  expect(
    request.mock.calls.filter(([input]) => input.type === "image.generate"),
  ).toHaveLength(1);
  next.unmount();

  const reads = request.mock.calls.filter(
    ([input]) => input.type === "image.operation.read",
  ).length;
  mount(client, "package-b");
  dialog = await open();
  expect(
    dialog.getByRole<HTMLTextAreaElement>("textbox", { name: "图片描述" })
      .value,
  ).toBe("");
  expect(
    request.mock.calls.filter(
      ([input]) => input.type === "image.operation.read",
    ),
  ).toHaveLength(reads);
  expect(
    request.mock.calls.some(
      ([input]) => input.type === "image.operation.latest",
    ),
  ).toBe(false);
});

test("upload and retry a failed add without model connections, while retaining the selected file and UTF-8 name", async () => {
  let full = true;
  const { client, request } = fixture((input) => {
    if (input.type === "image.connections.read")
      return { selectedConnectionId: null, connections: [] };
    if (input.type === "content.backgrounds.add" && full)
      throw new RuntimeRequestError("capacity", {
        kind: "runtime",
        details: { reason: "background_capacity" },
      });
  });
  setWebLocale("en");
  mount(client, "p", false);
  fireEvent.click(screen.getByRole("button", { name: "Story background" }));
  const dialog = within(
    screen.getByRole("dialog", { name: "Story background" }),
  );
  await dialog.findByText(
    "Select an image connection in Model settings, or upload an image from this device.",
  );
  const upload = within(dialog.getByRole("region", { name: "Local image" }));
  fireEvent.change(upload.getByLabelText("Upload an image from this device"), {
    target: {
      files: [
        new File(
          [Uint8Array.from(atob(png), (c) => c.charCodeAt(0))],
          "水".repeat(55) + ".png",
          { type: "image/png" },
        ),
      ],
    },
  });
  const title = await upload.findByRole<HTMLInputElement>("textbox", {
    name: "Background name",
  });
  expect(title.value).toBe("水".repeat(32));
  fireEvent.change(title, { target: { value: "Waterfront" } });
  fireEvent.click(upload.getByRole("button", { name: "Add to package" }));
  expect((await dialog.findByRole("alert")).textContent).toMatch(
    /package.+limit/iu,
  );
  expect(upload.getByDisplayValue("Waterfront")).toBeTruthy();
  full = false;
  fireEvent.click(upload.getByRole("button", { name: "Add to package" }));
  await dialog.findByRole("img", { name: "Waterfront" });
  expect(request).toHaveBeenCalledWith({
    type: "content.backgrounds.add",
    packageId: "p",
    title: "Waterfront",
    source: { kind: "upload", base64: png },
  });
  expect(
    request.mock.calls.some(([input]) => input.type === "image.generate"),
  ).toBe(false);
});

test("failed image generation keeps the editable prompt and gallery", async () => {
  let failed: ImageOperationView | null = null;
  const { client, request } = fixture((input) => {
    if (input.type === "image.generate") {
      failed = {
        operationId: input.operationId,
        connectionId: input.connectionId,
        prompt: input.prompt,
        status: "failed",
        error: "The image exceeds the 32 MiB limit.",
      };
      return failed;
    }
    if (input.type === "image.operation.read") return failed;
    if (input.type === "content.backgrounds.list")
      return [{ id: "old", title: "已有背景", assetUrl: "/before.png" }];
  });
  mount(client);
  const dialog = await open();
  fireEvent.change(dialog.getByRole("textbox", { name: "图片描述" }), {
    target: { value: "傍晚的街道" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "生成一张图" }));
  expect((await dialog.findByRole("alert")).textContent).toBe(
    "图片超过 32 MiB 上限。",
  );
  expect(dialog.getByDisplayValue("傍晚的街道")).toBeTruthy();
  expect(dialog.getByRole("img", { name: "已有背景" })).toBeTruthy();
  expect(dialog.queryByRole("button", { name: "加入内容包" })).toBeNull();
  expect(
    request.mock.calls.some(
      ([input]) => input.type === "content.backgrounds.add",
    ),
  ).toBe(false);
});

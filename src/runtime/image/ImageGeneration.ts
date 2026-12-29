import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  isImageProviderId,
  type ImageOperationView,
  type ImageRequest,
} from "../../protocol/imageConnections.ts";
import { V1ProtocolError } from "../../protocol/v1.ts";
import type { GenerationActivity } from "../GenerationActivity.ts";
import { isRecord } from "../model/ProviderValues.ts";
import { generateDirectImage } from "./DirectImageProviders.ts";
import { ImageConnectionStore } from "./ImageConnectionStore.ts";
import {
  hasImageFileError,
  publishImageFile,
  readImageJson,
} from "./ImageFiles.ts";
import {
  ImageOutcomeUnknownError,
  type ImageProviderConnection,
  type ImageTask,
} from "./ImageProvider.ts";
import {
  generateQueuedImage,
  ImageJobFailedError,
  isQueuedImageProvider,
} from "./QueuedImageProviders.ts";

type FrozenRoute = Omit<ImageProviderConnection, "apiKey">;
interface Operation {
  schemaVersion: 1;
  operationId: string;
  connectionId: string;
  prompt: string;
  route: FrozenRoute;
  status: ImageOperationView["status"];
  task?: ImageTask;
  error?: string;
  mediaType?: string;
}

const assets = new Map([
  ["image/png", "image.png"],
  ["image/jpeg", "image.jpg"],
  ["image/webp", "image.webp"],
  ["image/gif", "image.gif"],
]);

function invalid(message: string): never {
  throw new V1ProtocolError("invalid_request", message);
}

function validateId(id: string): void {
  if (
    typeof id !== "string" ||
    !/^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,127}$/u.test(id)
  )
    invalid("An image operation requires a valid operation ID.");
}

function fileKey(id: string): string {
  return createHash("sha256").update(id).digest("hex");
}

function validTask(value: unknown): value is ImageTask {
  return (
    isRecord(value) &&
    (value.kind === "job" || value.kind === "download") &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    (value.statusUrl === undefined || typeof value.statusUrl === "string") &&
    (value.resultUrl === undefined || typeof value.resultUrl === "string") &&
    (value.kind !== "download" || typeof value.resultUrl === "string")
  );
}

function view(record: Operation): ImageOperationView {
  return {
    operationId: record.operationId,
    connectionId: record.connectionId,
    prompt: record.prompt,
    status: record.status,
    ...(record.error ? { error: record.error } : {}),
    ...(record.status === "succeeded" && record.mediaType
      ? {
          mediaType: record.mediaType,
          assetUrl: `/api/runtime/v1/images/${encodeURIComponent(record.operationId)}`,
        }
      : {}),
  };
}

function safeFailure(error: unknown, key: string | undefined): string {
  const text = error instanceof Error ? error.message : "";
  const withoutKey = key ? text.replaceAll(key, "[redacted]") : text;
  return (
    withoutKey
      .replace(/https?:\/\/\S+|data:[^\s]+/giu, "[resource]")
      .slice(0, 400) || "The image request failed."
  );
}

export class ImageGeneration {
  readonly connections: ImageConnectionStore;
  readonly #root: string;
  readonly #fetch: typeof fetch;
  readonly #activity: GenerationActivity | undefined;
  readonly #shutdown = new AbortController();
  readonly #active = new Map<string, Promise<void>>();
  #admissions: Promise<void> = Promise.resolve();

  constructor(input: {
    configRoot: string;
    dataRoot: string;
    modelFetch?: typeof fetch;
    generationActivity?: GenerationActivity;
  }) {
    this.connections = new ImageConnectionStore(input.configRoot);
    this.#root = join(input.dataRoot, "image-generations-v1");
    this.#fetch =
      input.modelFetch ?? ((url, init) => globalThis.fetch(url, init));
    this.#activity = input.generationActivity;
  }

  handle(request: ImageRequest): Promise<unknown> {
    switch (request.type) {
      case "image.connections.read":
        return this.connections.view();
      case "image.connections.save":
        return this.connections.save(request.connection);
      case "image.connections.select":
        return this.connections.select(request.connectionId);
      case "image.connections.delete":
        return this.connections.remove(request.connectionId);
      case "image.generate":
        return this.#admit(() => this.#generate(request));
      case "image.operation.resume":
        return this.#admit(() => this.#resume(request.operationId));
      case "image.operation.read":
        return this.#read(request.operationId);
      case "image.operation.latest":
        return this.#latest(request.connectionId);
    }
  }

  async close(): Promise<void> {
    this.#shutdown.abort();
    await this.#admissions;
    await Promise.allSettled(this.#active.values());
  }

  /** Observe an already-admitted operation without issuing another provider request. */
  async waitForCompletion(operationId: string): Promise<void> {
    await this.#admissions;
    await this.#active.get(operationId);
  }

  async openAsset(operationId: string) {
    const result = await this.#read(operationId);
    const name = result?.mediaType ? assets.get(result.mediaType) : undefined;
    if (result?.status !== "succeeded" || !result.mediaType || !name)
      return undefined;
    const path = join(this.#directory(operationId), name);
    try {
      const file = await stat(path);
      if (!file.isFile()) return undefined;
      return {
        mediaType: result.mediaType,
        size: file.size,
        stream: createReadStream(path),
      };
    } catch (error) {
      if (hasImageFileError(error, "ENOENT")) return undefined;
      throw error;
    }
  }

  #directory(id: string) {
    return join(this.#root, "operations", fileKey(id));
  }
  #latestFile(connectionId: string) {
    return join(this.#root, "latest", fileKey(connectionId) + ".json");
  }
  #save(record: Operation, createOnly = false) {
    return publishImageFile(
      join(this.#directory(record.operationId), "request.json"),
      JSON.stringify(record),
      createOnly,
    );
  }

  async #load(id: string): Promise<Operation | null> {
    validateId(id);
    const dir = this.#directory(id);
    const activeBeforeRead = this.#active.has(id);
    const raw = await readImageJson(join(dir, "request.json"));
    if (raw === undefined) return null;
    if (
      !isRecord(raw) ||
      raw.schemaVersion !== 1 ||
      raw.operationId !== id ||
      typeof raw.prompt !== "string" ||
      typeof raw.connectionId !== "string" ||
      !isRecord(raw.route) ||
      !isImageProviderId(raw.route.provider) ||
      typeof raw.route.baseUrl !== "string" ||
      typeof raw.route.model !== "string" ||
      raw.route.apiKey !== undefined ||
      (raw.error !== undefined && typeof raw.error !== "string") ||
      (raw.task !== undefined && !validTask(raw.task)) ||
      (raw.status === "recoverable" && !raw.task) ||
      (raw.status === "succeeded" &&
        (typeof raw.mediaType !== "string" || !assets.has(raw.mediaType))) ||
      typeof raw.status !== "string" ||
      !["running", "succeeded", "failed", "recoverable", "unknown"].includes(
        raw.status,
      )
    )
      throw new Error("The saved image operation is damaged.");
    const record = raw as unknown as Operation;
    if (record.status !== "running" || this.#active.has(id)) return record;

    if (activeBeforeRead) return this.#load(id);

    // The image is published atomically before the successful receipt. A stop
    // in that gap must recover the already paid-for result.
    const files = await readdir(dir);
    for (const [mediaType, filename] of assets) {
      if (files.includes(filename))
        return { ...record, status: "succeeded", mediaType };
    }
    return record.task
      ? {
          ...record,
          status: "recoverable",
          error: "The Runtime stopped. Resume the existing image task.",
        }
      : {
          ...record,
          status: "unknown",
          error:
            "The previous image submission could not be confirmed. A new submission can incur another charge.",
        };
  }

  async #read(id: string): Promise<ImageOperationView | null> {
    await this.#admissions;
    const record = await this.#load(id);
    return record ? view(record) : null;
  }
  async #latest(connectionId: string): Promise<ImageOperationView | null> {
    await this.#admissions;
    const id = await readImageJson(this.#latestFile(connectionId));
    return typeof id === "string" ? this.#read(id) : null;
  }

  #admit<T>(callback: () => Promise<T>): Promise<T> {
    const value = this.#admissions.then(callback);
    this.#admissions = value.then(
      () => undefined,
      () => undefined,
    );
    return value;
  }

  async #generate(input: {
    operationId: string;
    connectionId: string;
    prompt: string;
  }): Promise<ImageOperationView> {
    const { operationId, connectionId, prompt } = input;
    if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 65_536)
      return invalid("Enter an image prompt of at most 65,536 characters.");
    const existing = await this.#load(operationId);
    if (existing) {
      if (existing.connectionId !== connectionId || existing.prompt !== prompt)
        throw new V1ProtocolError(
          "operation_conflict",
          "This image operation ID already belongs to a different request.",
        );
      return view(existing);
    }
    if (this.#shutdown.signal.aborted)
      return invalid("The Runtime is shutting down.");
    const connection = await this.connections.resolve(connectionId);
    const { apiKey: _apiKey, ...route } = connection;
    void _apiKey;
    const record: Operation = {
      schemaVersion: 1,
      operationId,
      connectionId,
      prompt,
      route,
      status: "running",
    };
    try {
      await this.#save(record, true);
    } catch (error) {
      // A second Runtime may have admitted this ID after our initial read.
      if (hasImageFileError(error, "EEXIST")) return this.#generate(input);
      throw error;
    }
    try {
      await publishImageFile(
        this.#latestFile(connectionId),
        JSON.stringify(operationId),
      );
    } catch (error) {
      record.status = "failed";
      record.error = "The image request could not be recorded locally.";
      await this.#save(record);
      throw error;
    }
    this.#launch(record, connection);
    return view(record);
  }

  async #resume(id: string): Promise<ImageOperationView> {
    const record = await this.#load(id);
    if (!record) return invalid("The image operation does not exist.");
    if (record.status !== "recoverable" || !record.task) return view(record);
    if (this.#shutdown.signal.aborted)
      return invalid("The Runtime is shutting down.");
    const current = await this.connections.resolve(record.connectionId);
    if (
      current.provider !== record.route.provider ||
      current.baseUrl !== record.route.baseUrl
    )
      return invalid(
        "Restore this operation's original image provider and service URL to resume it.",
      );
    const connection = {
      ...record.route,
      ...(current.apiKey ? { apiKey: current.apiKey } : {}),
    };
    record.status = "running";
    delete record.error;
    await this.#save(record);
    this.#launch(record, connection);
    return view(record);
  }

  #launch(record: Operation, connection: ImageProviderConnection) {
    const release = this.#activity?.start();
    const task = this.#run(record, connection).finally(() => {
      this.#active.delete(record.operationId);
      release?.();
    });
    this.#active.set(record.operationId, task);
    // If local storage stops accepting writes the last durable record still
    // distinguishes resumable work from an unconfirmed paid submission.
    void task.catch(() => undefined);
  }

  async #run(record: Operation, connection: ImageProviderConnection) {
    const dispatch = isQueuedImageProvider(connection.provider)
      ? generateQueuedImage
      : generateDirectImage;
    let published = false;
    try {
      const result = await dispatch({
        connection,
        prompt: record.prompt,
        fetch: this.#fetch,
        signal: AbortSignal.any([
          this.#shutdown.signal,
          AbortSignal.timeout(10 * 60 * 1000),
        ]),
        ...(record.task ? { task: record.task } : {}),
        onTask: async (task) => {
          record.task = task;
          await this.#save(record);
        },
      });
      const name = assets.get(result.mediaType);
      if (!name) throw new Error("The image format is unsupported.");
      await publishImageFile(
        join(this.#directory(record.operationId), name),
        result.bytes,
      );
      published = true;
      record.mediaType = result.mediaType;
      record.status = "succeeded";
      delete record.task;
      await this.#save(record);
    } catch (error) {
      if (published) throw error;
      const knownFailure = error instanceof ImageJobFailedError;
      record.status =
        record.task && !knownFailure
          ? "recoverable"
          : error instanceof ImageOutcomeUnknownError
            ? "unknown"
            : "failed";
      if (record.status === "failed") delete record.task;
      record.error = safeFailure(error, connection.apiKey);
      await this.#save(record);
    }
  }
}

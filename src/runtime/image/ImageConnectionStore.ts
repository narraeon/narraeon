import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  isImageProviderId,
  type ImageComfyWorkflow,
  type ImageConnectionLibraryView,
  type ImageConnectionSettings,
  type SaveImageConnectionInput,
} from "../../protocol/imageConnections.ts";
import { V1ProtocolError } from "../../protocol/v1.ts";
import { isRecord } from "../model/ProviderValues.ts";
import { isSameModelServiceOrigin } from "../../protocol/modelConnections.ts";
import { checkedComfyWorkflow } from "./ComfyImageWorkflow.ts";
import { publishImageFile, readImageJson } from "./ImageFiles.ts";
import type { ImageProviderConnection } from "./ImageProvider.ts";

interface StoredConnection extends ImageProviderConnection {
  connectionId: string;
  name: string;
}
interface StoredLibrary {
  schemaVersion: 1;
  selectedConnectionId: string | null;
  connections: StoredConnection[];
}

function invalid(message: string): never {
  throw new V1ProtocolError("invalid_request", message);
}

function text(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= limit
  );
}

function comfySettings(value: unknown): ImageComfyWorkflow {
  try {
    return structuredClone(checkedComfyWorkflow(value).config);
  } catch (error) {
    return invalid(
      error instanceof Error ? error.message : "Invalid ComfyUI API workflow.",
    );
  }
}

function settings(input: unknown): ImageConnectionSettings {
  if (
    !isRecord(input) ||
    !text(input.name, 160) ||
    !isImageProviderId(input.provider)
  )
    return invalid("Choose an image provider and name the connection.");
  const provider = input.provider;
  if (
    typeof input.model !== "string" ||
    input.model.length > 512 ||
    (!input.model.trim() &&
      provider !== "sd_webui" &&
      provider !== "comfyui" &&
      provider !== "stability")
  )
    return invalid("Enter a model for the image service.");
  const url =
    typeof input.baseUrl === "string" ? URL.parse(input.baseUrl) : null;
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return invalid(
      "Use an HTTP(S) image service URL without credentials, a query or a fragment.",
    );
  if (
    input.toolModel !== undefined &&
    (typeof input.toolModel !== "string" ||
      input.toolModel.length > 512 ||
      (input.toolModel.trim() && provider !== "openai_responses_image"))
  )
    return invalid(
      "A separate tool model is only used by the Responses image tool.",
    );
  if (input.comfy !== undefined && provider !== "comfyui")
    return invalid("A workflow is only used by a ComfyUI image connection.");
  return {
    name: input.name.trim(),
    provider,
    baseUrl: url.href.replace(/\/+$/u, ""),
    model: input.model.trim(),
    ...(input.toolModel?.trim() ? { toolModel: input.toolModel.trim() } : {}),
    ...(provider === "comfyui" ? { comfy: comfySettings(input.comfy) } : {}),
  };
}

function publicLibrary(doc: StoredLibrary): ImageConnectionLibraryView {
  return {
    selectedConnectionId: doc.selectedConnectionId,
    connections: doc.connections.map(({ apiKey, ...view }) => ({
      ...view,
      hasApiKey: !!apiKey,
    })),
  };
}

export class ImageConnectionStore {
  readonly #path: string;
  #tail: Promise<void> = Promise.resolve();

  constructor(configRoot: string) {
    this.#path = join(configRoot, "image-connections", "library.json");
  }

  async #load(): Promise<StoredLibrary> {
    const raw = await readImageJson(this.#path);
    if (raw === undefined)
      return { schemaVersion: 1, selectedConnectionId: null, connections: [] };
    if (
      !isRecord(raw) ||
      raw.schemaVersion !== 1 ||
      !Array.isArray(raw.connections) ||
      (raw.selectedConnectionId !== null &&
        typeof raw.selectedConnectionId !== "string")
    )
      throw new Error("The image connection library is damaged.");
    const ids = new Set<string>();
    const connections = raw.connections.map(
      (item: unknown): StoredConnection => {
        if (
          !isRecord(item) ||
          !text(item.connectionId, 128) ||
          ids.has(item.connectionId) ||
          (item.apiKey !== undefined && typeof item.apiKey !== "string")
        )
          throw new Error(
            "The image connection library contains an invalid record.",
          );
        ids.add(item.connectionId);
        // Validate persisted input with the same policy as new connections.
        const value = settings(item);
        return {
          ...value,
          connectionId: item.connectionId,
          ...(typeof item.apiKey === "string" && item.apiKey
            ? { apiKey: item.apiKey }
            : {}),
        };
      },
    );
    if (raw.selectedConnectionId !== null && !ids.has(raw.selectedConnectionId))
      throw new Error(
        "The selected image connection is missing from the library.",
      );
    return {
      schemaVersion: 1,
      selectedConnectionId: raw.selectedConnectionId,
      connections,
    };
  }

  async view(): Promise<ImageConnectionLibraryView> {
    await this.#tail;
    return publicLibrary(await this.#load());
  }

  async resolve(id: string): Promise<ImageProviderConnection> {
    await this.#tail;
    const { connections } = await this.#load();
    const found = connections.find((item) => item.connectionId === id);
    if (!found)
      return invalid(
        "The image connection is missing. Select or save an image connection.",
      );
    const { connectionId: _id, name: _name, ...connection } = found;
    void _id;
    void _name;
    return connection;
  }

  save(input: SaveImageConnectionInput): Promise<ImageConnectionLibraryView> {
    return this.#edit((doc) => {
      const value = settings(input);
      const previous = doc.connections.find(
        (c) => c.connectionId === input.connectionId,
      );
      if (input.connectionId !== undefined && !previous)
        return invalid("The saved image connection no longer exists.");
      if (
        input.apiKey !== undefined &&
        (typeof input.apiKey !== "string" ||
          input.apiKey.length > 16_384 ||
          /[\r\n]/u.test(input.apiKey))
      )
        return invalid("The image service credential is invalid.");
      const apiKey =
        input.apiKey?.trim() ??
        (previous?.provider === value.provider &&
        isSameModelServiceOrigin(previous.baseUrl, value.baseUrl)
          ? previous.apiKey
          : undefined);
      if (
        !apiKey &&
        value.provider !== "sd_webui" &&
        value.provider !== "comfyui"
      )
        return invalid("Enter an API key for this image service.");
      if (!previous && doc.connections.length >= 64)
        return invalid("The workspace already has 64 image connections.");
      const saved = {
        ...value,
        connectionId: previous?.connectionId ?? randomUUID(),
        ...(apiKey ? { apiKey } : {}),
      };
      if (previous) doc.connections[doc.connections.indexOf(previous)] = saved;
      else {
        doc.connections.push(saved);
        doc.selectedConnectionId = saved.connectionId;
      }
    });
  }

  select(id: string): Promise<ImageConnectionLibraryView> {
    return this.#edit((doc) => {
      if (!doc.connections.some((item) => item.connectionId === id))
        return invalid("The image connection no longer exists.");
      doc.selectedConnectionId = id;
    });
  }
  remove(id: string): Promise<ImageConnectionLibraryView> {
    return this.#edit((doc) => {
      doc.connections = doc.connections.filter(
        (item) => item.connectionId !== id,
      );
      if (id === doc.selectedConnectionId)
        doc.selectedConnectionId = doc.connections[0]?.connectionId ?? null;
    });
  }

  #edit(
    change: (doc: StoredLibrary) => void,
  ): Promise<ImageConnectionLibraryView> {
    const result = this.#tail.then(async () => {
      const doc = await this.#load();
      change(doc);
      await publishImageFile(this.#path, JSON.stringify(doc));
      return publicLibrary(doc);
    });
    this.#tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import * as yazl from "yazl";
import {
  streamFile,
  extractArchive,
  WorldArchiveError,
} from "../archive/WorldArchiveZip.ts";
import {
  maxContentStreamArchiveBytes,
  maxMediaAssets,
  maxMediaBytes,
  maxMediaIndexBytes,
} from "../../protocol/media.ts";
import { maxImageBytes } from "../image/ImageBytes.ts";
import {
  isManagedMediaFile,
  isMediaPath,
  mediaIndexPath,
  MediaStore,
} from "../image/MediaStore.ts";
import type { ContentTreeFile } from "./ContentTreeFile.ts";
import type { ContentWorkspaceLimits } from "./ContentLimits.ts";

interface TransferMetadata {
  archiveId: string;
  fileName: string;
  bytes: number;
}
interface DownloadRecord {
  root: string;
  metadata: TransferMetadata;
}
const expiredMs = 60 * 60 * 1000;

/** Reuse worlds' bounded stream ZIP readers/writers, without their world manifest. */
export class ContentArchiveTransfer {
  readonly #exports = new Map<string, DownloadRecord>();
  async unpack<T>(
    source: Readable,
    limits: ContentWorkspaceLimits,
    accept: (files: ContentTreeFile[], source: MediaStore) => Promise<T>,
  ): Promise<T> {
    const root = await mkdtemp(join(tmpdir(), "narraeon-package-import-"));
    try {
      const zip = join(root, "archive.zip"),
        staging = join(root, "package");
      await streamFile(source, zip, maxContentStreamArchiveBytes);
      await mkdir(staging, { mode: 0o700 });
      let textBytes = 0,
        mediaBytes = 0,
        textCount = 0;
      const entries = await extractArchive(
        zip,
        staging,
        {
          archiveBytes: maxContentStreamArchiveBytes,
          extractedBytes:
            limits.maxTotalBytes + maxMediaBytes + maxMediaIndexBytes,
          entries: limits.maxFiles + maxMediaAssets * 3 + 32,
          entryBytes: maxMediaIndexBytes,
        },
        (path, bytes) => {
          if (path === mediaIndexPath) {
            if (bytes > maxMediaIndexBytes)
              throw new WorldArchiveError(
                "limit_exceeded",
                "Media index exceeds capacity",
              );
          } else if (isManagedMediaFile(path)) {
            mediaBytes += bytes;
            if (bytes > maxImageBytes || mediaBytes > maxMediaBytes)
              throw new WorldArchiveError(
                "limit_exceeded",
                "Media library exceeds capacity",
              );
          } else {
            textBytes += bytes;
            textCount++;
            if (
              bytes > limits.maxFileBytes ||
              textBytes > limits.maxTotalBytes ||
              textCount > limits.maxFiles
            )
              throw new WorldArchiveError(
                "limit_exceeded",
                "Content text tree exceeds capacity",
              );
          }
        },
      );
      const store = new MediaStore(staging);
      const { index, blobs } = await store.archiveEntries();
      const wanted = new Set(blobs.map((b) => b.path));
      if (
        index.assets.length ||
        index.visualStyle ||
        entries.has(mediaIndexPath)
      )
        wanted.add(mediaIndexPath);
      const files: ContentTreeFile[] = [];
      for (const path of entries.keys()) {
        if (path.startsWith("media/")) {
          if (!isMediaPath(path) || !wanted.has(path))
            throw new WorldArchiveError(
              "invalid_archive",
              `Unexpected managed media file: ${path}`,
            );
          continue;
        }
        const bytes = await readFile(join(staging, path));
        if (isManagedMediaFile(path))
          files.push({
            path,
            encoding: "base64",
            contents: bytes.toString("base64"),
          });
        else {
          try {
            files.push({
              path,
              contents: new TextDecoder("utf-8", {
                fatal: true,
                ignoreBOM: true,
              }).decode(bytes),
            });
          } catch {
            files.push({
              path,
              encoding: "base64",
              contents: bytes.toString("base64"),
            });
          }
        }
      }
      return await accept(files, store);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
  async prepare(
    fileName: string,
    files: readonly ContentTreeFile[],
    store: MediaStore,
  ): Promise<TransferMetadata> {
    const root = await mkdtemp(join(tmpdir(), "narraeon-package-export-"));
    const archiveId = randomUUID();
    try {
      const { index, blobs } = await store.archiveEntries();
      const zip = new yazl.ZipFile();
      const stream = zip.outputStream as Readable;
      zip.on("error", (error: Error) => stream.destroy(error));
      const output = streamFile(
        stream,
        join(root, "archive.zip"),
        maxContentStreamArchiveBytes,
      );
      let bytes: number;
      try {
        for (const f of files)
          zip.addBuffer(
            Buffer.from(
              f.contents,
              f.encoding === "base64" ? "base64" : "utf8",
            ),
            f.path,
          );
        if (index.assets.length || index.visualStyle)
          zip.addBuffer(
            Buffer.from(JSON.stringify(index) + "\n"),
            mediaIndexPath,
          );
        for (const blob of blobs)
          zip.addFile(blob.absolutePath, blob.path, { compress: false });
        zip.end();
        ({ bytes } = await output);
      } catch (error) {
        stream.destroy(
          error instanceof Error
            ? error
            : new Error("Content ZIP export failed"),
        );
        await output.catch(() => undefined);
        throw error;
      }
      const metadata = { archiveId, fileName, bytes };
      this.#exports.set(archiveId, { root, metadata });
      setTimeout(() => {
        void this.#cleanup(archiveId).catch(() => undefined);
      }, expiredMs).unref();
      return metadata;
    } catch (error) {
      await rm(root, { recursive: true, force: true });
      throw error;
    }
  }
  async #cleanup(id: string) {
    const value = this.#exports.get(id);
    if (!value) return;
    this.#exports.delete(id);
    await rm(value.root, { recursive: true, force: true });
  }
  async check(id: string) {
    const value = this.#exports.get(id);
    if (
      !value ||
      (await stat(join(value.root, "archive.zip")).catch(() => undefined))
        ?.size !== value.metadata.bytes
    )
      throw new WorldArchiveError(
        "invalid_archive",
        "Content archive is no longer available",
      );
    return value;
  }
  async download(id: string) {
    const { root, metadata } = await this.check(id);
    return {
      metadata,
      stream: createReadStream(join(root, "archive.zip")),
      cleanup: () => this.#cleanup(id),
    };
  }
}

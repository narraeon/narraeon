import type { MediaReference } from "../../shared/world-documents/MediaReference.ts";
import { WorldDocumentIndex } from "./documents/WorldDocumentIndex.ts";
import { WorldDocumentRevision } from "./documents/WorldDocumentRevision.ts";
import type {
  WorldDocumentDiagnostic,
  WorldDocumentFile,
  WorldDocumentLayout,
  WorldDocumentQuery,
  WorldDocumentQueryResult,
  WorldDocumentRevisionRequest,
  WorldDocumentRevisionResult,
  WorldDocumentSnapshotStatus,
} from "./documents/WorldDocumentTypes.ts";

export type * from "./documents/WorldDocumentTypes.ts";
export {
  formatWorldDocumentLocator,
  locatorStartsWith,
  validMarkdownLocator,
  validYamlLocator,
} from "../../shared/world-documents/WorldDocumentSource.ts";

export class WorldDocumentStore {
  static open(input: {
    readonly layout: WorldDocumentLayout;
    readonly files: readonly WorldDocumentFile[];
    readonly mediaAssets?: readonly MediaReference[] | undefined;
  }): WorldDocumentStore {
    return new WorldDocumentStore(
      new WorldDocumentIndex(
        input.layout,
        input.files,
        undefined,
        input.mediaAssets,
      ),
    );
  }

  readonly id: string;
  readonly layout: WorldDocumentLayout;
  readonly logicalRoot: "world" | "state";
  readonly files: readonly WorldDocumentFile[];
  readonly mediaAssets: readonly MediaReference[];
  readonly diagnostics: readonly WorldDocumentDiagnostic[];
  readonly status: WorldDocumentSnapshotStatus;
  readonly #index: WorldDocumentIndex;

  private constructor(index: WorldDocumentIndex) {
    this.#index = index;
    this.id = index.id;
    this.layout = index.layout;
    this.logicalRoot = index.logicalRoot;
    this.files = index.files;
    this.mediaAssets = index.mediaAssets;
    this.diagnostics = index.diagnostics;
    this.status = index.status;
    Object.freeze(this);
  }

  /** Open the next snapshot, reusing inspections of byte-identical files. */
  withFiles(files: readonly WorldDocumentFile[]): WorldDocumentStore {
    return new WorldDocumentStore(this.#index.withFiles(files));
  }

  withMediaAssets(mediaAssets: readonly MediaReference[]): WorldDocumentStore {
    return new WorldDocumentStore(
      new WorldDocumentIndex(this.layout, this.files, undefined, mediaAssets),
    );
  }

  /** A tool response can exclude ambiguous new image refs without changing
   * read resolution or the validity of previously persisted document refs. */
  revise(
    request: WorldDocumentRevisionRequest,
    proposalRefs?: ReadonlyMap<string, string | null>,
  ): WorldDocumentRevisionResult {
    return new WorldDocumentRevision(
      this.#index,
      (index) => new WorldDocumentStore(index),
      proposalRefs,
    ).revise(request);
  }

  query(request: WorldDocumentQuery): WorldDocumentQueryResult {
    return this.#index.query(request);
  }
}

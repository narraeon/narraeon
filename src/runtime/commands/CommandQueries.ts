import { type V1PlayTimelinePage } from "../../protocol/v1.ts";
import { type PlayCallChain } from "../play/PlayCallChain.ts";
import {
  FileNativeWorldCreationError,
  type FileNativeWorldStore,
} from "../world/FileNativeWorldStore.ts";

// 先取得当前端点再按它读取的请求，在端点被回退丢弃时最多重做这么多次（#94）。
const currentEndpointReadAttempts = 3;

export async function readPlayTimeline(
  worlds: FileNativeWorldStore,
  playCallChains: PlayCallChain,
  worldId: string,
  limit: number,
  cursor?: string,
  expectedWorldHead?: string,
): Promise<V1PlayTimelinePage> {
  let page = await worlds.playTimeline.readPage(worldId, limit, cursor);
  const activeInvocationExchangeId = playCallChains.currentInvocationExchangeId(
    worldId,
    page.activeChainId,
  );
  if (
    activeInvocationExchangeId === null &&
    page.activeStatus === "interrupted" &&
    page.activeFreshContextReason !== "play_tool_protocol_changed" &&
    page.activeChainId !== null
  ) {
    const marker = await worlds.playAdvances.readCurrent(
      worldId,
      page.activeChainId,
    );
    if (marker?.advanceKind === "response" && marker.acceptPartial) {
      // Finish the player's previously recorded local choice before displaying its state.
      await playCallChains.inspectWorld(worldId);
      if (
        expectedWorldHead !== undefined &&
        expectedWorldHead !== (await worlds.currentHead(worldId))
      )
        throw new FileNativeWorldCreationError(
          "endpoint_read_conflict",
          "The accepted story advanced while the world page was loading.",
        );
      page = await worlds.playTimeline.readPage(worldId, limit, cursor);
    }
  }
  // Followups keep the live context running after the durable main reply settles.
  return {
    ...page,
    activeInvocationExchangeId,
    ...(activeInvocationExchangeId === null
      ? {}
      : {
          activeStatus: "running",
          activeCanRetry: false,
          activeCanContinuePartial: false,
          activeAcceptablePartialEventId: undefined,
          activeLastFailure: null,
          activeLastFailureKind: undefined,
          activeFreshContextReason: undefined,
        }),
  };
}

export async function readingCurrentEndpoint<T>(
  read: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await read();
    } catch (error: unknown) {
      if (
        !(
          error instanceof FileNativeWorldCreationError &&
          (error.code === "endpoint_discarded" ||
            error.code === "endpoint_read_conflict")
        ) ||
        attempt >= currentEndpointReadAttempts
      )
        throw error;
    }
  }
}

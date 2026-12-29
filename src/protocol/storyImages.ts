/** Optional player-added visual association, not another image operation. */
export interface StoryImageView {
  messageId: string;
  assetId: string;
}

/** Play narrative commits contain one narrator message at the committed head. */
export function storyNarrativeMessageId(
  head: string | undefined,
): string | undefined {
  const matched = /^commit:([1-9][0-9]*)$/u.exec(head ?? "");
  return matched ? "message." + matched[1] + ".1.narrator" : undefined;
}

export type StoryImageRequest =
  | { type: "story-image.list"; worldId: string }
  | ({ type: "story-image.attach"; worldId: string } & StoryImageView);

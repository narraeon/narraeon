import { useState } from "react";
import type { MediaAssetView } from "../protocol/media.ts";
import type { StoryVisualSection } from "../shared/story-visual-blocks.ts";
import { uiText } from "./i18n.ts";
import { useMediaLibrary } from "./MediaWorkspace.tsx";
import { StoryRichText, type StoryImageResolver } from "./StoryRichText.tsx";
import styles from "./StoryVisualBlocks.module.css";

export interface StoryVisualEnvironment {
  resolveImage: StoryImageResolver;
  onImage: (asset: MediaAssetView, alt: string, opener: HTMLElement) => void;
}

const noImages: StoryImageResolver = () => undefined;
const noAction = () => undefined;

export function StoryVisualBlock({
  section,
  visuals,
}: {
  section: Exclude<StoryVisualSection, { kind: "text" }>;
  visuals?: StoryVisualEnvironment | undefined;
}) {
  // A text-only story or richtext without image references does not read the gallery.
  useMediaLibrary(
    visuals !== undefined &&
      (section.kind === "image"
        ? section.ref !== ""
        : section.complete &&
          /<img\b/iu.test(section.body) &&
          section.body.includes("@")),
  );
  if (section.kind === "image") {
    const asset = visuals?.resolveImage(section.ref);
    if (!asset || !visuals) return <>{section.alt}</>;
    return (
      <StoryInlineImage
        key={asset.id}
        asset={asset}
        alt={section.alt}
        onImage={visuals.onImage}
      />
    );
  }
  if (!section.complete)
    return <div className={styles.pending}>{section.body}</div>;
  return (
    <StoryRichText
      source={section.body}
      resolveImage={visuals?.resolveImage ?? noImages}
      onImage={visuals?.onImage ?? noAction}
    />
  );
}

export function StoryInlineImage({
  asset,
  alt,
  onImage,
}: {
  asset: MediaAssetView;
  alt: string;
  onImage: StoryVisualEnvironment["onImage"];
}) {
  const [failed, setFailed] = useState(false);
  const label = alt || uiText("图片");
  if (asset.state === "planned")
    return (
      <figure className={styles.imageFigure} data-story-inline-image={asset.id}>
        <button
          type="button"
          className={styles.placeholder}
          onClick={(event) => onImage(asset, label, event.currentTarget)}
        >
          {uiText("生成图片")} · {label}
        </button>
      </figure>
    );
  if (failed) return <>{alt}</>;
  return (
    <figure className={styles.imageFigure} data-story-inline-image={asset.id}>
      <button
        type="button"
        aria-label={label}
        onClick={(event) => onImage(asset, label, event.currentTarget)}
      >
        <img
          src={asset.assetUrl}
          alt={label}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      </button>
      {alt && <figcaption>{alt}</figcaption>}
    </figure>
  );
}

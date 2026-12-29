import { useState, type ReactNode } from "react";
import type { MediaAssetView } from "../protocol/media.ts";
import {
  imageProposal,
  type StoryVisualSection,
} from "../shared/story-visual-blocks.ts";
import { uiText } from "./i18n.ts";
import { StoryRichText, type StoryImageResolver } from "./StoryRichText.tsx";
import styles from "./StoryVisualBlocks.module.css";

export interface StoryVisualEnvironment {
  resolveImage: StoryImageResolver;
  onImage: (asset: MediaAssetView, alt: string, opener: HTMLElement) => void;
  /** Present only for authoritative committed narratives. */
  renderProposal?: (
    start: number,
    description: string,
    aspect?: string,
  ) => ReactNode;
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
  if (section.kind === "image") {
    const asset = visuals?.resolveImage(section.ref);
    return asset === undefined ? (
      <>{section.alt}</>
    ) : (
      <StoryInlineImage
        key={asset.id}
        asset={asset}
        alt={section.alt}
        onImage={visuals!.onImage}
      />
    );
  }
  if (!section.complete) {
    return <div className={styles.pending}>{section.body}</div>;
  }
  if (section.kind === "richtext") {
    return (
      <StoryRichText
        source={section.body}
        resolveImage={visuals?.resolveImage ?? noImages}
        onImage={visuals?.onImage ?? noAction}
      />
    );
  }
  const { description, aspect } = imageProposal(section.body);
  if (!description) return null;
  return visuals?.renderProposal ? (
    <>{visuals.renderProposal(section.start, description, aspect)}</>
  ) : (
    <details className={styles.proposal}>
      <summary>{uiText("配图建议")}</summary>
      <p>{description}</p>
      {aspect && (
        <p>
          {uiText("建议画幅")} {aspect}
        </p>
      )}
    </details>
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
  if (failed) return <>{alt}</>;
  const label = alt || uiText("图片");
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

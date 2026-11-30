import {
  useId,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { ReadingRange } from "./ReadingRange.tsx";
import { uiText } from "./i18n.ts";
import type { WorldBackgrounds } from "./useWorldBackgrounds.ts";
import styles from "./WorldStoryBackground.module.css";

export function WorldStorySurface({
  backgrounds,
  readerRef,
  children,
}: {
  backgrounds: WorldBackgrounds;
  readerRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const image = backgrounds.selected;
  return (
    <div
      className={styles.surface}
      style={
        image && !backgrounds.imageFailed
          ? ({
              "--world-image-opacity": backgrounds.blend.imageOpacity / 100,
              "--world-text-backdrop-opacity":
                backgrounds.blend.textBackdropOpacity / 100,
            } as CSSProperties)
          : undefined
      }
    >
      {image && !backgrounds.imageFailed && (
        <img
          key={image.assetUrl}
          className={styles.backdrop}
          src={image.assetUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          onError={() => backgrounds.markFailed(image)}
        />
      )}
      <section
        ref={readerRef}
        className="world-reader-scroll"
        aria-label={uiText("世界游玩")}
      >
        {children}
      </section>
    </div>
  );
}

export function WorldBackgroundPicker({
  backgrounds,
}: {
  backgrounds: WorldBackgrounds;
}) {
  const labelId = useId();
  return (
    <>
      {backgrounds.images.length > 0 && (
        <label className={styles.picker}>
          <span id={labelId}>{uiText("游玩背景")}</span>
          <select
            aria-labelledby={labelId}
            value={backgrounds.selected?.id ?? ""}
            onChange={(event) => backgrounds.choose(event.target.value)}
          >
            <option value="">{uiText("无背景")}</option>
            {backgrounds.images.map((image) => (
              <option key={image.id} value={image.id}>
                {image.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {backgrounds.selected && !backgrounds.imageFailed && (
        <>
          <ReadingRange
            label={uiText("背景图浓度")}
            value={backgrounds.blend.imageOpacity}
            min={0}
            max={100}
            step={1}
            output={backgrounds.blend.imageOpacity + "%"}
            valueText={backgrounds.blend.imageOpacity + "%"}
            onChange={(value, duringGesture) =>
              backgrounds.adjustBlend("imageOpacity", value, duringGesture)
            }
            onCommit={backgrounds.finishBlend}
          />
          <ReadingRange
            label={uiText("正文底色浓度")}
            value={backgrounds.blend.textBackdropOpacity}
            min={0}
            max={100}
            step={1}
            output={backgrounds.blend.textBackdropOpacity + "%"}
            valueText={backgrounds.blend.textBackdropOpacity + "%"}
            onChange={(value, duringGesture) =>
              backgrounds.adjustBlend(
                "textBackdropOpacity",
                value,
                duringGesture,
              )
            }
            onCommit={backgrounds.finishBlend}
          />
        </>
      )}
      {(backgrounds.listFailed || backgrounds.imageFailed) && (
        <div className={styles.error}>
          <span role="status">
            {uiText(
              backgrounds.listFailed
                ? "背景列表未能载入。"
                : "这张背景图片未能载入。",
            )}
          </span>
          <button
            type="button"
            className="secondary-button"
            onClick={backgrounds.retry}
          >
            {uiText("重新加载背景")}
          </button>
        </div>
      )}
    </>
  );
}

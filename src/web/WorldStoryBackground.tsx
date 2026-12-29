import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ReadingRange } from "./ReadingRange.tsx";
import { uiText } from "./i18n.ts";
import type { WorldBackgrounds } from "./useWorldBackgrounds.ts";
import styles from "./WorldStoryBackground.module.css";
import { MediaGalleryButton, useMediaWorkspace } from "./MediaWorkspace.tsx";
import { useMediaLightbox } from "./MediaLightbox.tsx";
import { watchWorldSceneInk } from "./WorldSceneInk.ts";

export function WorldPlaySurface({
  backgrounds,
  workspaceRoot,
  leftRailOpen,
  rightRailOpen,
  children,
}: {
  backgrounds: WorldBackgrounds;
  workspaceRoot: HTMLElement | null;
  leftRailOpen: boolean;
  rightRailOpen: boolean;
  children: ReactNode;
}) {
  const image =
    backgrounds.imageFailed || backgrounds.selected?.state === "planned"
      ? null
      : backgrounds.selected;
  const surface = useRef<HTMLDivElement>(null);
  const photo = useRef<HTMLImageElement>(null);
  const sceneInk = useRef<ReturnType<typeof watchWorldSceneInk> | null>(null);
  const { imageOpacity, textBackdropOpacity } = backgrounds.blend;
  useLayoutEffect(() => {
    const host = workspaceRoot ?? surface.current;
    if (!host || !image || !photo.current) return;
    sceneInk.current = watchWorldSceneInk(host, photo.current);
    return () => {
      sceneInk.current?.dispose();
      sceneInk.current = null;
    };
  }, [workspaceRoot, image]);
  useLayoutEffect(() => {
    const host = workspaceRoot ?? surface.current;
    if (!host || !image) return;
    // The same values style the navigation above the reader and the surfaces inside it.
    host.style.setProperty("--world-image-opacity", String(imageOpacity / 100));
    host.style.setProperty(
      "--world-text-backdrop-opacity",
      String(textBackdropOpacity / 100),
    );
    sceneInk.current?.update(imageOpacity / 100, textBackdropOpacity / 100);
    return () => {
      host.style.removeProperty("--world-image-opacity");
      host.style.removeProperty("--world-text-backdrop-opacity");
    };
  }, [workspaceRoot, image, imageOpacity, textBackdropOpacity]);
  const picture = image && (
    <img
      key={image.assetUrl}
      ref={photo}
      className={styles.backdrop}
      data-auto={
        (backgrounds.automatic &&
          backgrounds.choice === "__automatic__" &&
          !image.legacyBackground) ||
        undefined
      }
      src={image.assetUrl}
      style={
        image.focalPoint
          ? {
              objectPosition: `${image.focalPoint.x * 100}% ${image.focalPoint.y * 100}%`,
            }
          : undefined
      }
      alt=""
      aria-hidden="true"
      draggable={false}
      onError={() => backgrounds.markFailed(image)}
    />
  );
  return (
    <div
      ref={surface}
      className={`world-reader-shell ${styles.surface}`}
      data-left-rail-open={leftRailOpen}
      data-right-rail-open={rightRailOpen}
      data-has-background={image ? true : undefined}
    >
      {picture && workspaceRoot
        ? createPortal(picture, workspaceRoot)
        : picture}
      {children}
    </div>
  );
}

export function WorldBackgroundPicker({
  backgrounds,
}: {
  backgrounds: WorldBackgrounds;
}) {
  const labelId = useId();
  const openImage = useMediaLightbox();
  const workspace = useMediaWorkspace();
  const selected = backgrounds.selected;
  return (
    <>
      {(backgrounds.selected !== undefined ||
        backgrounds.images.length > 0 ||
        backgrounds.choice !== "__automatic__") && (
        <label className={styles.picker}>
          <span id={labelId}>{uiText("游玩背景")}</span>
          <select
            aria-labelledby={labelId}
            value={
              backgrounds.automatic
                ? backgrounds.choice
                : (backgrounds.selected?.id ?? "")
            }
            onChange={(event) =>
              backgrounds.choose(
                event.target.value === "__automatic__"
                  ? null
                  : event.target.value,
              )
            }
          >
            {backgrounds.automatic && (
              <option value="__automatic__">{uiText("自动跟随")}</option>
            )}
            <option value="">{uiText("无背景")}</option>
            {backgrounds.choice &&
              backgrounds.choice !== "__automatic__" &&
              !backgrounds.images.some(
                (image) => image.id === backgrounds.choice,
              ) && (
                <option value={backgrounds.choice}>
                  {uiText("已锁定背景")}
                </option>
              )}
            {backgrounds.images
              .filter((image) => !image.retired)
              .map((image) => (
                <option key={image.id} value={image.id}>
                  {image.title}
                </option>
              ))}
          </select>
        </label>
      )}
      {backgrounds.automatic && (
        <div className="form-actions">
          <MediaGalleryButton />
          {selected &&
            (selected.state === "planned" ? (
              <button
                type="button"
                onClick={(event) =>
                  workspace?.open({ assetId: selected.id }, event.currentTarget)
                }
              >
                {uiText("生成图片")}
              </button>
            ) : (
              <button
                type="button"
                onClick={(event) => openImage(selected, event.currentTarget)}
              >
                {uiText("查看背景原图")}
              </button>
            ))}
        </div>
      )}
      {selected && selected.state !== "planned" && !backgrounds.imageFailed && (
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
            label={uiText("阅读底色浓度")}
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

/** A planned background has no pixels yet. Offer the same asset fill dialog
 * beside the story, without treating absence as an image loading error. */
export function WorldBackgroundPlaceholder({
  backgrounds,
}: {
  backgrounds: WorldBackgrounds;
}) {
  const workspace = useMediaWorkspace();
  const image = backgrounds.selected;
  if (image?.state !== "planned" || !workspace) return null;
  return (
    <button
      type="button"
      className="secondary-button"
      onClick={(event) =>
        workspace.open({ assetId: image.id }, event.currentTarget)
      }
    >
      {uiText("生成背景图")}
    </button>
  );
}

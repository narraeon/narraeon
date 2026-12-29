import {
  createContext,
  useContext,
  useCallback,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type {
  DisplayImage,
  ReadyDisplayImage,
} from "../protocol/playerImages.ts";
import { useMediaWorkspace } from "./MediaWorkspace.tsx";
import { useModalDialog } from "./useModalDialog.ts";
import { uiText } from "./i18n.ts";
import styles from "./MediaPresentation.module.css";

export type { DisplayImage } from "../protocol/playerImages.ts";
type OpenImage = (image: ReadyDisplayImage, opener?: HTMLElement) => void;
const LightboxContext = createContext<OpenImage>(() => {
  /* previews may omit the host */
});
export function useMediaLightbox(): OpenImage {
  return useContext(LightboxContext);
}
export function MediaLightboxProvider({ children }: { children: ReactNode }) {
  const [image, setImage] = useState<ReadyDisplayImage | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const open = useCallback((next: ReadyDisplayImage, trigger?: HTMLElement) => {
    opener.current =
      trigger ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    setImage(next);
  }, []);
  return (
    <LightboxContext.Provider value={open}>
      {children}
      {image &&
        createPortal(
          <Lightbox
            key={image.assetUrl}
            image={image}
            opener={opener}
            close={() => setImage(null)}
          />,
          document.body,
        )}
    </LightboxContext.Provider>
  );
}
function Lightbox({
  image,
  opener,
  close,
}: {
  image: ReadyDisplayImage;
  opener: React.RefObject<HTMLElement | null>;
  close: () => void;
}) {
  const id = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const [failed, setFailed] = useState(false);
  const modal = useModalDialog({
    open: true,
    busy: false,
    opener,
    initialFocus: closeButton,
    onDismiss: close,
  });
  return (
    <dialog {...modal} className={styles.lightbox} aria-labelledby={id}>
      <header>
        <h2 id={id}>{image.title || uiText("查看图片")}</h2>
        <button ref={closeButton} type="button" onClick={close}>
          {uiText("关闭")}
        </button>
      </header>
      {failed ? (
        <p role="alert">{uiText("这张图片未能载入。")}</p>
      ) : (
        <img
          src={image.assetUrl}
          alt={image.title || uiText("图片")}
          onError={() => setFailed(true)}
        />
      )}
      {image.description && <p>{image.description}</p>}
    </dialog>
  );
}
/** Player-facing broken images disappear as a unit; no empty card or alt-only
 * heading remains. Authoring/gallery surfaces opt into visible errors. */
export function MediaImage({
  image,
  cropped = false,
  showError = false,
  className = "",
  caption,
}: {
  image: DisplayImage;
  cropped?: boolean;
  showError?: boolean;
  className?: string;
  caption?: string;
}) {
  const open = useMediaLightbox();
  const workspace = useMediaWorkspace();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (image.state === "planned")
    return (
      <button
        type="button"
        className={`${styles.imageCard} ${styles.plannedCard} ${className}`}
        disabled={!workspace}
        aria-label={
          image.title
            ? uiText("生成图片：{title}", { title: image.title })
            : uiText("生成图片")
        }
        onClick={(event) =>
          workspace?.open({ assetId: image.id }, event.currentTarget)
        }
      >
        <span>{uiText("生成图片")}</span>
        {(caption || image.title) && <span>{caption || image.title}</span>}
      </button>
    );
  if (failedUrl === image.assetUrl)
    return showError ? (
      <p role="alert">{uiText("这张图片未能载入。")}</p>
    ) : null;
  return (
    <button
      type="button"
      className={`${styles.imageCard} ${className}`}
      data-cropped={cropped || undefined}
      aria-label={
        image.title
          ? uiText("查看图片：{title}", { title: image.title })
          : uiText("查看图片")
      }
      onClick={(event) => open(image, event.currentTarget)}
    >
      <img
        src={image.assetUrl}
        alt={image.title}
        loading="lazy"
        style={
          image.focalPoint
            ? {
                objectPosition: `${image.focalPoint.x * 100}% ${image.focalPoint.y * 100}%`,
              }
            : undefined
        }
        onError={() => setFailedUrl(image.assetUrl)}
      />
      {caption && <span>{caption}</span>}
    </button>
  );
}

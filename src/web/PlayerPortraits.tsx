import { useState } from "react";
import type { DisplayImage } from "../protocol/playerImages.ts";
import { MediaImage } from "./MediaLightbox.tsx";
import { uiText } from "./i18n.ts";
import styles from "./MediaPresentation.module.css";
export function PlayerPortraits({
  portraits,
  placement,
}: {
  portraits: readonly DisplayImage[];
  placement: "rail" | "narrow";
}) {
  const [open, setOpen] = useState(placement === "narrow");
  if (!portraits.length) return null;
  const collapsible = placement === "narrow" || portraits.length > 4;
  return (
    <section
      className={
        placement === "rail" ? styles.portraitsRail : styles.portraitsNarrow
      }
      aria-label={uiText("在场人物图片")}
    >
      {collapsible && (
        <button
          className="text-button"
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {uiText("在场人物图片")} ({portraits.length}) {open ? "▾" : "▸"}
        </button>
      )}
      {(!collapsible || open) && (
        <div
          className={styles.portraitGrid}
          data-count={portraits.length > 4 ? "many" : portraits.length}
        >
          {portraits.map((image, index) => (
            <MediaImage
              image={image}
              key={image.id + ":" + image.title + ":" + index}
              cropped
              {...(image.title ? { caption: image.title } : {})}
            />
          ))}
        </div>
      )}
    </section>
  );
}

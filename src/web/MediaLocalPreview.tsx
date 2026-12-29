import { useEffect, useRef, useState } from "react";
import { uiText } from "./i18n.ts";
export function LocalImage({ file }: { file: File }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [unavailable, setUnavailable] = useState<File>();
  useEffect(() => {
    if (typeof createImageBitmap !== "function") return;
    let current = true;
    // Decode the selected file locally. The host restricts image URLs to its own HTTP origin.
    void createImageBitmap(file)
      .then((image) => {
        try {
          if (!current || !canvas.current) return;
          const scale = Math.min(1, 1024 / Math.max(image.width, image.height));
          const element = canvas.current;
          element.width = Math.max(1, Math.round(image.width * scale));
          element.height = Math.max(1, Math.round(image.height * scale));
          const context = element.getContext("2d");
          if (context)
            context.drawImage(image, 0, 0, element.width, element.height);
          else setUnavailable(file);
        } finally {
          image.close();
        }
      })
      .catch(() => {
        if (current) setUnavailable(file);
      });
    return () => {
      current = false;
    };
  }, [file]);
  if (unavailable === file || typeof createImageBitmap !== "function")
    return <p className={"field-note"}>{uiText("无法预览这张本机图片。")}</p>;
  return <canvas ref={canvas} role="img" aria-label={file.name} />;
}

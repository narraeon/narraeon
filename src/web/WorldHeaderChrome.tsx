import styles from "./WorldHeaderChrome.module.css";
import { useAndroidBack } from "./androidBridge.ts";
import { ArtifactExtensionMount } from "./ArtifactExtensionHost.tsx";
import { uiText } from "./i18n.ts";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
  type RefObject,
} from "react";

export type WorldReadingRail = "documents" | "ai-reading";

const mobileHeaderQuery = "(max-width: 640px)";

export function WorldHeaderChrome({
  worldTitle,
  leftRailOpen,
  nowButtonRef,
  rightRail,
  rightRailId,
  documentsButtonRef,
  aiReadingButtonRef,
  moreButtonRef,
  readingOpen,
  readingButtonRef,
  readingPanelId,
  onBack,
  onToggleNow,
  onToggleRail,
  onToggleReading,
  onManage,
}: {
  worldTitle: string;
  leftRailOpen: boolean;
  nowButtonRef: Ref<HTMLButtonElement>;
  rightRail: WorldReadingRail | null;
  rightRailId: string;
  documentsButtonRef: RefObject<HTMLButtonElement | null>;
  aiReadingButtonRef: Ref<HTMLButtonElement>;
  moreButtonRef: RefObject<HTMLButtonElement | null>;
  readingOpen: boolean;
  readingButtonRef: Ref<HTMLButtonElement>;
  readingPanelId: string;
  onBack?: (() => void) | undefined;
  onToggleNow: () => void;
  onToggleRail: (tab: WorldReadingRail) => void;
  onToggleReading: () => void;
  onManage: (opener: HTMLButtonElement) => void;
}) {
  const headerRef = useRef<HTMLElement>(null);
  const [tools, setTools] = useState<HTMLDivElement | null>(null);
  const toolsId = useId();
  const [compact, setCompact] = useState(
    () => window.matchMedia?.(mobileHeaderQuery).matches ?? false,
  );
  const [toolsOpen, setToolsOpen] = useState(false);

  function closeTools() {
    setToolsOpen(false);
  }
  function dismissTools() {
    closeTools();
    moreButtonRef.current?.focus({ preventScroll: true });
  }
  useAndroidBack(compact && toolsOpen, dismissTools);

  useLayoutEffect(() => {
    const media = window.matchMedia?.(mobileHeaderQuery);
    if (!media) return;
    const change = () => {
      if (tools?.contains(document.activeElement)) {
        moreButtonRef.current?.focus({ preventScroll: true });
      }
      setToolsOpen(false);
      setCompact(media.matches);
    };
    media.addEventListener?.("change", change);
    return () => media.removeEventListener?.("change", change);
  }, [moreButtonRef, tools]);

  useLayoutEffect(() => {
    if (!toolsOpen) return;
    documentsButtonRef.current?.focus({ preventScroll: true });
    function dismissOutside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !tools?.contains(event.target) &&
        !moreButtonRef.current?.contains(event.target)
      )
        setToolsOpen(false);
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () =>
      document.removeEventListener("pointerdown", dismissOutside, true);
  }, [toolsOpen, tools, moreButtonRef, documentsButtonRef]);

  useLayoutEffect(() => {
    const header = headerRef.current;
    if (header === null) return;

    const updateOverlayTop = () => {
      const bottom = header.getBoundingClientRect().bottom;
      const zoom = header.currentCSSZoom || 1;
      header.style.setProperty(
        "--world-reader-header-bottom",
        `${bottom / zoom}px`,
      );
    };

    updateOverlayTop();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(updateOverlayTop);
    observer?.observe(header, { box: "border-box" });
    // The workspace app bar can move the header without changing its own height.
    // The visual header wrapper uses display: contents on desktop. Observe
    // the actual boxed reader as well as the wrapper (which gains a box on mobile).
    let ancestor = header.parentElement;
    while (ancestor) {
      observer?.observe(ancestor);
      if (getComputedStyle(ancestor).display !== "contents") break;
      ancestor = ancestor.parentElement;
    }
    window.addEventListener("resize", updateOverlayTop);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateOverlayTop);
    };
  }, []);

  function activateRail(tab: WorldReadingRail) {
    closeTools();
    onToggleRail(tab);
  }

  return (
    <header
      ref={headerRef}
      className={`world-reader-header ${styles.readerHeader}`}
    >
      <nav
        className={`world-floating-chrome world-floating-chrome-left ${styles.chrome}`}
        aria-label={uiText("世界与状态")}
      >
        {onBack !== undefined && (
          <button
            type="button"
            onClick={onBack}
            aria-label={uiText("返回工作区")}
          >
            ←
          </button>
        )}
        <button
          ref={nowButtonRef}
          type="button"
          className={leftRailOpen ? "is-current" : ""}
          aria-pressed={leftRailOpen}
          onClick={onToggleNow}
        >
          {uiText("此刻")}
        </button>
      </nav>

      <h1
        className={`world-floating-title ${styles.readerTitle}`}
        title={worldTitle}
      >
        {worldTitle}
      </h1>

      <nav
        className={`world-floating-chrome world-floating-chrome-right ${styles.chrome}`}
        aria-label={uiText("世界阅读工具")}
        onKeyDown={(event) => {
          if (toolsOpen && event.key === "Escape" && !event.defaultPrevented) {
            event.preventDefault();
            event.stopPropagation();
            dismissTools();
          }
        }}
        onBlur={(event) => {
          if (
            toolsOpen &&
            event.relatedTarget &&
            event.relatedTarget !== moreButtonRef.current &&
            !tools?.contains(event.relatedTarget)
          )
            closeTools();
        }}
      >
        <div
          ref={setTools}
          id={toolsId}
          className={compact ? styles.menu : styles.tools}
          hidden={compact && !toolsOpen}
          role={compact ? "group" : undefined}
          aria-label={compact ? uiText("更多世界工具") : undefined}
        >
          <button
            ref={documentsButtonRef}
            type="button"
            className={rightRail === "documents" ? "is-current" : ""}
            aria-expanded={rightRail === "documents"}
            aria-controls={rightRailId}
            onClick={() => activateRail("documents")}
          >
            {uiText("世界")}
          </button>
          <button
            ref={aiReadingButtonRef}
            type="button"
            className={rightRail === "ai-reading" ? "is-current" : ""}
            aria-expanded={rightRail === "ai-reading"}
            aria-controls={rightRailId}
            onClick={() => activateRail("ai-reading")}
          >
            {uiText("AI 读取")}
          </button>
          {compact && (
            <button
              type="button"
              onClick={() => {
                closeTools();
                if (moreButtonRef.current) onManage(moreButtonRef.current);
              }}
            >
              {uiText("世界管理")}
            </button>
          )}
        </div>
        <ArtifactExtensionMount
          mount="overlay"
          overlayLauncher={{
            container: tools,
            menuButton: compact ? moreButtonRef : undefined,
            closeMenu: closeTools,
          }}
        />
        <button
          ref={readingButtonRef}
          type="button"
          className={readingOpen ? "is-current" : ""}
          aria-label={uiText("阅读设置")}
          aria-expanded={readingOpen}
          aria-controls={readingOpen ? readingPanelId : undefined}
          onClick={onToggleReading}
        >
          Aa
        </button>
        <button
          ref={moreButtonRef}
          type="button"
          className={styles.manage}
          aria-label={compact ? uiText("更多世界工具") : uiText("世界管理")}
          aria-controls={compact ? toolsId : undefined}
          aria-expanded={compact ? toolsOpen : undefined}
          onClick={(event) => {
            if (!compact) onManage(event.currentTarget);
            else if (toolsOpen) dismissTools();
            else setToolsOpen(true);
          }}
        >
          ⋯
        </button>
      </nav>
    </header>
  );
}

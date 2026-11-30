import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

export function useReadingNavigation(
  reader: HTMLElement | null,
  header: RefObject<HTMLElement | null>,
) {
  const [collapsedFor, setCollapsedFor] = useState<HTMLElement | null>(null);
  const collapsed = reader !== null && collapsedFor === reader;
  const recall = useRef<(() => void) | null>(null);
  const focusAfterRecall = useRef(false);

  useLayoutEffect(() => {
    if (!collapsed && focusAfterRecall.current) {
      focusAfterRecall.current = false;
      header.current
        ?.querySelector<HTMLElement>(
          "button:not(:disabled), select:not(:disabled)",
        )
        ?.focus({ preventScroll: true });
    }
  }, [collapsed, header]);

  useEffect(() => {
    const bar = header.current;
    if (!reader || !bar) return;
    const lifetime = new AbortController();
    const listen = { passive: true, signal: lifetime.signal };
    let timer: ReturnType<typeof setTimeout>;
    let usingMouse = false;
    const menuChanges = new MutationObserver(() => {
      menuChanges.disconnect();
      idle();
    });
    const hide = () => {
      if (usingMouse || bar.contains(document.activeElement)) return;
      const menu =
        bar.querySelector('[aria-expanded="true"]') ??
        reader.parentElement?.querySelector(
          '.world-floating-chrome-right [aria-expanded="true"]',
        );
      const panel = reader.parentElement?.querySelector(
        "dialog[open], .world-reading-popover",
      );
      if (menu || panel) {
        // A short story may receive no further gestures after a panel closes.
        if (menu)
          menuChanges.observe(menu, {
            attributes: true,
            attributeFilter: ["aria-expanded"],
          });
        if (panel?.parentElement) {
          menuChanges.observe(panel.parentElement, { childList: true });
          menuChanges.observe(panel, {
            attributes: true,
            attributeFilter: ["open"],
          });
        }
        return;
      }
      menuChanges.disconnect();
      setCollapsedFor(reader);
    };
    function idle(delay = 3500) {
      clearTimeout(timer);
      timer = setTimeout(hide, delay);
    }
    function show() {
      setCollapsedFor(null);
      idle();
    }
    recall.current = show;
    idle(2200);
    document.addEventListener(
      "keydown",
      (event) => {
        // Scrolling can move the browser's starting Tab position into the timeline even while body has focus.
        if (
          event.key !== "Tab" ||
          event.shiftKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.defaultPrevented ||
          !bar.inert ||
          document.activeElement !== document.body
        )
          return;
        event.preventDefault();
        focusAfterRecall.current = true;
        show();
      },
      { signal: lifetime.signal },
    );
    bar.addEventListener(
      "pointermove",
      (event) => {
        if (event.pointerType === "mouse") usingMouse = true;
      },
      listen,
    );
    bar.addEventListener(
      "pointerleave",
      () => {
        usingMouse = false;
        idle();
      },
      listen,
    );
    bar.addEventListener("focusout", () => idle(), listen);

    // Gesture direction is available at both scroll boundaries and on a single short opening.
    // Never cancel the browser's native reading scroll or infer intent from layout adjustments.
    let wheelDistance = 0;
    let lastWheel = 0;
    reader.addEventListener(
      "wheel",
      (event) => {
        if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY))
          return;
        const dy =
          event.deltaY *
          (event.deltaMode === 1
            ? 16
            : event.deltaMode === 2
              ? reader.clientHeight
              : 1);
        if (
          event.timeStamp - lastWheel > 250 ||
          Math.sign(wheelDistance) !== Math.sign(dy)
        )
          wheelDistance = 0;
        lastWheel = event.timeStamp;
        wheelDistance += dy;
        if (Math.abs(wheelDistance) < 12) return;
        if (wheelDistance < 0) show();
        else hide();
        wheelDistance = 0;
      },
      listen,
    );
    let touch: Touch | null = null;
    reader.addEventListener(
      "touchstart",
      (event) => {
        touch = event.touches.length === 1 ? event.touches.item(0) : null;
      },
      listen,
    );
    reader.addEventListener(
      "touchmove",
      (event) => {
        const point = event.touches.length === 1 ? event.touches.item(0) : null;
        if (!point || touch?.identifier !== point.identifier) {
          touch = null;
          return;
        }
        const dy = point.clientY - touch.clientY;
        if (
          Math.abs(dy) < 22 ||
          Math.abs(dy) <= Math.abs(point.clientX - touch.clientX)
        )
          return;
        if (dy > 0) show();
        else hide();
        touch = point;
      },
      listen,
    );
    reader.addEventListener(
      "keydown",
      (event) => {
        if (
          event.defaultPrevented ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          (event.target instanceof Element &&
            event.target.closest(
              "button, input, textarea, select, [contenteditable=true]",
            ))
        )
          return;
        if (["ArrowUp", "PageUp", "Home"].includes(event.key)) show();
        if (["ArrowDown", "PageDown", "End"].includes(event.key)) hide();
      },
      { signal: lifetime.signal },
    );
    return () => {
      clearTimeout(timer);
      lifetime.abort();
      menuChanges.disconnect();
      setCollapsedFor((current) => (current === reader ? null : current));
      recall.current = null;
    };
  }, [reader, header]);

  return {
    collapsed,
    reveal: (focus: boolean) => {
      focusAfterRecall.current = focus;
      recall.current?.();
    },
  };
}

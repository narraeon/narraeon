type RGB = readonly [number, number, number];
type Region = "navigation" | "title" | "story" | "composer";
type ThemeInk = "dark" | "muted" | "accent" | "paper";
const message =
  ":is(.narrator-message,.player-message,.call-chain-player,.call-chain-assistant:not(.is-interrupted)) > article";
// Only text printed directly on the scene participates. Menus, failure notices,
// code blocks and the filled send button have their own paper and ink.
const regions: Record<Region, string> = {
  navigation:
    ".workspace-brand,.workspace-navigation > button,.workspace-creation-tools > button,.workspace-header-actions :is(select,.workspace-model-button,.workspace-model-toggle,.workspace-menu-toggle)",
  title:
    ".world-floating-title,.world-floating-chrome > button,.world-floating-chrome > div:not([role]) > button,.workspace-navigation-reveal",
  story: [
    message + " > p",
    message + " > header > strong",
    message + " > header > span:not(:has(button))",
    message + " > :is(header,span) button[aria-expanded]",
    message + " [data-story-markdown] :is(p,li,h1,h2,h3,h4,h5,h6,a)",
    ".story-context-boundary > span",
  ].join(","),
  composer:
    ".world-composer-dock :is(textarea,.world-turn-note-field input,.world-turn-note-field > span,.world-turn-note-clear,.model-required-callout > p,.model-required-callout > button,.play-plan-note,details[name=world-composer-menu] > summary)",
};

const resolution = 64;
const linear = Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
function luminance(r: number, g: number, b: number): number {
  return (
    0.2126 * linear[Math.round(r)]! +
    0.7152 * linear[Math.round(g)]! +
    0.0722 * linear[Math.round(b)]!
  );
}
function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
const clamp = (v: number) => Math.max(0, Math.min(1, v));

export function watchWorldSceneInk(host: HTMLElement, image: HTMLImageElement) {
  let pixels: Uint8ClampedArray | undefined;
  let photoOpacity = 0,
    paperOpacity = 0;
  let frame = 0,
    discover = true;
  const tracked = new Map<
    HTMLElement,
    { region: Region; preferred: ThemeInk }
  >();
  const visible = new Set<HTMLElement>();
  const observer =
    typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver((entries) => {
          for (const { target, isIntersecting } of entries) {
            const el = target as HTMLElement;
            if (isIntersecting) visible.add(el);
            else visible.delete(el);
          }
          schedule();
        });
  const header = host.querySelector(".world-reader-header");
  const column = host.querySelector(".world-story-column");
  const reader = host.querySelector(".world-reader-scroll");
  const nav = host.querySelector(".workspace-header");

  let paper: RGB, bar: RGB;
  let inkLevels: Record<ThemeInk, number>;
  function load() {
    if (!image.naturalWidth || pixels) return;
    const tile = document.createElement("canvas");
    tile.width = tile.height = resolution;
    try {
      const source = tile.getContext("2d", { willReadFrequently: true });
      if (!source) return;
      const theme = getComputedStyle(host);
      function rgb(css: string): RGB {
        source!.fillStyle = css;
        source!.fillRect(0, 0, 1, 1);
        const [r, g, b] = source!.getImageData(0, 0, 1, 1).data;
        return [r!, g!, b!];
      }
      paper = rgb(theme.getPropertyValue("--surface"));
      bar = nav
        ? rgb(
            getComputedStyle(nav).getPropertyValue(
              "--workspace-navigation-color",
            ),
          )
        : paper;
      // Read the palette from the theme, never from previously adapted lettering.
      inkLevels = {
        dark: luminance(...rgb(theme.getPropertyValue("--text"))),
        accent: luminance(...rgb(theme.getPropertyValue("--accent"))),
        muted: luminance(...rgb(theme.getPropertyValue("--muted"))),
        paper: luminance(...paper),
      };
      // Draw the displayed image onto its real paper once, including transparent pixels.
      source.fillStyle = theme.getPropertyValue("--surface");
      source.fillRect(0, 0, resolution, resolution);
      source.drawImage(image, 0, 0, resolution, resolution);
      pixels = source.getImageData(0, 0, resolution, resolution).data;
    } catch {
      // Canvas readback can be disabled by browser privacy settings.
      return;
    }
    draw();
  }
  function findText() {
    const removed = new Set(tracked.keys());
    for (const region of Object.keys(regions) as Region[]) {
      for (const el of host.querySelectorAll<HTMLElement>(regions[region])) {
        removed.delete(el);
        if (tracked.has(el)) continue;
        const preferred =
          region === "navigation"
            ? "paper"
            : el.matches("a, article > header > :is(strong,span)")
              ? "accent"
              : el.matches(
                    "summary,.model-required-callout > p,.story-context-boundary > span",
                  )
                ? "muted"
                : "dark";
        tracked.set(el, { region, preferred });
        visible.add(el);
        observer?.observe(el);
      }
    }
    for (const el of removed) {
      tracked.delete(el);
      visible.delete(el);
      observer?.unobserve(el);
      delete el.dataset.sceneInk;
    }
  }
  function draw() {
    if (!pixels) return;
    if (discover) {
      discover = false;
      findText();
    }
    const viewport = image.getBoundingClientRect();
    if (!viewport.width || !viewport.height) return;
    const scale = Math.max(
      viewport.width / image.naturalWidth,
      viewport.height / image.naturalHeight,
    );
    const width = image.naturalWidth * scale,
      height = image.naturalHeight * scale;
    const position = getComputedStyle(image).objectPosition.split(/\s+/u);
    const positionFraction = (value: string | undefined) =>
      value?.endsWith("%") ? clamp(parseFloat(value) / 100) : 0.5;
    const left =
        viewport.left +
        (viewport.width - width) * positionFraction(position[0]),
      top =
        viewport.top +
        (viewport.height - height) * positionFraction(position[1]);
    const title = header?.getBoundingClientRect(),
      story = column?.getBoundingClientRect(),
      scroll = reader?.getBoundingClientRect();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const featherX = Math.min(innerWidth * 0.07, (1 - paperOpacity) * 5 * rem),
      featherY = Math.min(innerHeight * 0.05, (1 - paperOpacity) * 3 * rem);
    const changes: [HTMLElement, string][] = [];
    for (const el of visible) {
      const info = tracked.get(el);
      if (!info) continue;
      const { region } = info;
      const rect = el.getBoundingClientRect();
      const clip = region === "story" && scroll ? scroll : viewport;
      const x0 = Math.max(rect.left, clip.left),
        x1 = Math.min(rect.right, clip.right);
      const y0 = Math.max(rect.top, clip.top),
        y1 = Math.min(rect.bottom, clip.bottom);
      if (x0 >= x1 || y0 >= y1) continue;
      const backing = region === "navigation" ? bar : paper;
      const samples: number[] = [];
      for (const dy of [0.16, 0.5, 0.84])
        for (const dx of [0.12, 0.5, 0.88]) {
          const x = x0 + (x1 - x0) * dx,
            y = y0 + (y1 - y0) * dy;
          const ix = Math.min(
            resolution - 1,
            Math.floor(clamp((x - left) / width) * resolution),
          );
          const iy = Math.min(
            resolution - 1,
            Math.floor(clamp((y - top) / height) * resolution),
          );
          const offset = 4 * (iy * resolution + ix);
          let cover = paperOpacity;
          if (region === "title" && title?.height) {
            const fade = clamp(((y - title.top) / title.height - 0.6) / 0.4);
            cover += (Math.max(0, 2 * cover - 1) - cover) * fade;
          } else if (region === "story" && story && featherX && featherY) {
            cover *=
              clamp(
                0.5 + Math.min(x - story.left, story.right - x) / featherX,
              ) *
              clamp(0.5 + Math.min(y - story.top, story.bottom - y) / featherY);
          }
          const channel = (i: 0 | 1 | 2) =>
            (paper[i] + (pixels![offset + i]! - paper[i]) * photoOpacity) *
              (1 - cover) +
            backing[i] * cover;
          samples.push(luminance(channel(0), channel(1), channel(2)));
        }
      const background = samples.sort((a, b) => a - b)[4]!;
      // Leave room for one channel of rounding between canvas and CSS compositing.
      const tone =
        [info.preferred, "dark", "paper"].find(
          (candidate) =>
            contrast(inkLevels[candidate as ThemeInk], background) >= 4.65,
        ) ??
        (contrast(1, background) > contrast(0, background) ? "white" : "black");
      if (el.dataset.sceneInk !== tone) changes.push([el, tone]);
    }
    for (const [el, tone] of changes) el.dataset.sceneInk = tone;
  }
  function schedule() {
    if (!frame && pixels)
      frame = requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
  }
  const mutations = new MutationObserver(() => {
    discover = true;
    schedule();
  });
  mutations.observe(host, { childList: true, subtree: true });
  const resize =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
  for (const node of [host, reader, host.querySelector(".world-composer-dock")])
    if (node) resize?.observe(node);
  host.addEventListener("scroll", schedule, { capture: true, passive: true });
  window.addEventListener("resize", schedule);
  image.addEventListener("load", load);
  return {
    update(photo: number, backdrop: number) {
      photoOpacity = photo;
      paperOpacity = backdrop;
      if (!pixels && image.complete) load();
      else schedule();
    },
    dispose() {
      pixels = undefined;
      image.removeEventListener("load", load);
      host.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
      resize?.disconnect();
      mutations.disconnect();
      cancelAnimationFrame(frame);
      for (const el of tracked.keys()) delete el.dataset.sceneInk;
    },
  };
}

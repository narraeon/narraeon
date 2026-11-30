// Entry styles may have finished (or failed) before the module executes.
function loaded(link: HTMLLinkElement): Promise<boolean> {
  if (link.dataset.loadFailed === "true") return Promise.resolve(false);
  if (link.sheet !== null) return Promise.resolve(true);
  return settled(link);
}

function retry(link: HTMLLinkElement): Promise<boolean> {
  const url = new URL(link.href);
  url.searchParams.set(
    "narraeon-style-retry",
    `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  link.removeAttribute("data-load-failed");
  return settled(link, url.href);
}

function settled(link: HTMLLinkElement, href?: string): Promise<boolean> {
  // Install listeners before setting href; even a cached response may be immediate.
  return new Promise((resolve) => {
    const finish = (success: boolean) => {
      link.removeEventListener("load", onLoad);
      link.removeEventListener("error", onError);
      resolve(success);
    };
    const onLoad = () => finish(true);
    const onError = () => finish(false);
    link.addEventListener("load", onLoad);
    link.addEventListener("error", onError);
    if (href !== undefined) link.href = href;
  });
}

export async function ensureAppStyles(root: Element): Promise<void> {
  const links = Array.from(
    document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
  );
  const results = await Promise.all(
    links.map(async (link) => {
      if (await loaded(link)) return true;
      // A short proxy outage can reject two back-to-back requests.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 450));
      return retry(link);
    }),
  );
  const chinese = navigator.language.toLowerCase().startsWith("zh");
  let failed = links.filter((_link, index) => !results[index]);
  while (failed.length > 0) {
    const panel = document.createElement("div");
    panel.setAttribute("role", "alert");
    panel.style.cssText =
      "margin:32px auto;padding:24px;max-width:480px;font:16px/1.6 system-ui;color:#17212b;background:#fff;border:1px solid #ccc;border-radius:12px";
    const message = document.createElement("p");
    message.textContent = chinese
      ? "页面样式加载失败，请检查网络后重试。"
      : "Page styles could not load. Check your connection and try again.";
    const button = document.createElement("button");
    button.textContent = chinese ? "重新加载样式" : "Retry loading styles";
    button.style.cssText = "font:inherit;padding:8px 16px;cursor:pointer";
    panel.append(message, button);
    root.replaceChildren(panel);
    await new Promise<void>((resolve) => {
      button.addEventListener("click", () => resolve(), { once: true });
    });
    button.disabled = true;
    button.textContent = chinese ? "正在加载…" : "Loading…";
    const attempts = await Promise.all(failed.map(retry));
    failed = failed.filter((_link, index) => !attempts[index]);
  }
  root.replaceChildren();
}

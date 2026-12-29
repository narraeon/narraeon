import { lookup } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, Dispatcher1Wrapper } from "undici";
import type { RequestInit as NodeRequestInit } from "undici-types";
import type { ImageProviderCall } from "./ImageProvider.ts";

function publicAddress(address: string) {
  const parsed = ipaddr.process(address);
  return (
    parsed.range() === "unicast" &&
    (parsed instanceof ipaddr.IPv4 ||
      parsed.match(ipaddr.IPv6.parse("2000::"), 3))
  );
}

// Validate the answers used by the socket itself, including a new connection after a DNS change.
const publicLookup: LookupFunction = (host, options, callback) => {
  lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "");
    const first = addresses[0];
    if (!first || addresses.some(({ address }) => !publicAddress(address)))
      return callback(new Error("图片下载域名指向非公网地址。"), "");
    if (options.all) callback(null, addresses);
    else callback(null, first.address, first.family);
  });
};

// The compatibility adapter accepts both Node 24's bundled Undici 7 dispatch
// handlers and newer handlers. Its package declares the newer signature only.
const publicDispatcher = new Dispatcher1Wrapper(
  new Agent({ connect: { lookup: publicLookup } }),
) as unknown as NonNullable<NodeRequestInit["dispatcher"]>;

export function validHttpUrl(raw: string, relativeTo?: URL): URL {
  let url: URL;
  try {
    url = new URL(raw, relativeTo);
  } catch {
    throw new Error("图片服务提供了无效地址。");
  }
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password
  )
    throw new Error("图片服务地址必须是没有内嵌凭据的 HTTP(S) 地址。");
  return url;
}

function downloadUrl(raw: string, base: URL, relativeTo?: URL) {
  const url = validHttpUrl(raw, relativeTo);
  if (url.origin === base.origin) return url;
  const host = url.hostname.replace(/^\[|\]$/gu, "").replace(/\.$/u, "");
  const denied = isIP(host)
    ? !publicAddress(host)
    : !host.includes(".") ||
      host.endsWith(".localhost") ||
      host.endsWith(".local");
  if (denied) throw new Error("已阻止下载其他本地服务的文件。");
  return url;
}

/** Save a direct download before network I/O. A queued generation keeps its original job. */
export async function downloadImageResponse(
  call: ImageProviderCall,
  source: string,
) {
  const base = validHttpUrl(call.connection.baseUrl);
  let url = downloadUrl(source, base);
  if (!call.task)
    await call.onTask({ kind: "download", id: "image", resultUrl: url.href });
  for (let count = 0; count < 6; count++) {
    const init = {
      method: "GET",
      headers: { Accept: "image/*" },
      signal: call.signal,
      credentials: "omit",
      redirect: "manual",
      ...(url.origin === base.origin ? {} : { dispatcher: publicDispatcher }),
    } as const;
    let response: Response;
    try {
      response = await call.fetch(url, init);
    } catch {
      throw new Error("图片下载失败，可使用已保存的结果地址重试。");
    }
    if (response.ok) return response;
    void response.body?.cancel().catch(() => undefined);
    const location = response.headers.get("location");
    if (![301, 302, 303, 307, 308].includes(response.status) || !location)
      throw new Error(`图片下载失败（HTTP ${response.status}）。`);
    url = downloadUrl(location, base, url);
  }
  throw new Error("图片下载重定向过多。");
}

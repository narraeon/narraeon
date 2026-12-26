import type { V1PlayerActionInput } from "../protocol/v1.ts";
import { readPlayerAction } from "./player-action.ts";
import type { StoryPresentationItem } from "./story-presentation.ts";
import type { FrontendArtifactExtensionSummary } from "./ArtifactDebugger.tsx";
import { BuiltinPlayerViewPanel } from "./BuiltinPlayerViewPanel.tsx";
import { assistantResponseKind } from "./WorldPlayStore.ts";
import { useAndroidBack } from "./androidBridge.ts";
import { uiText } from "./i18n.ts";
import {
  mountLabel,
  mountOrder,
  type ArtifactMountName,
} from "./playPresetEditorLabels.ts";
import type { V1PlayTimelineItem } from "../protocol/v1.ts";
/* eslint-disable react-refresh/only-export-components */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

import { createClientId } from "./ClientId.ts";

export type FrontendRegexScope =
  "raw_text" | "markdown_html" | "structured_payload";
export type FrontendRegexErrorPolicy = "fallback" | "skip" | "fail";

export interface FrontendRegexRule {
  enabled?: boolean;
  order: number;
  scope: FrontendRegexScope;
  pattern: string;
  flags: string;
  replace: string;
  maxMatches: number;
  errorPolicy: FrontendRegexErrorPolicy;
}

export interface FrontendExtensionBundle {
  status:
    "ready" | "missing_revision" | "invalid_revision" | "missing_declaration";
  preset?: { id: string; revision: string };
  source?: "artifact" | "player_view";
  authority?: "non_authoritative_artifact" | "committed_player_view_projection";
  lifecycle?: "operation_frozen" | "current_preset" | "current_view";
  displayName?: string;
  mount?: ArtifactMountName;
  declaration?: {
    outputName: string;
    channel: string;
    key?: string;
    contentType:
      "text/plain" | "text/markdown" | "application/json" | "text/html";
    projection: "append" | "replace" | "upsert" | "transient" | "hidden";
    save: "none" | "operation" | "commit";
    invalidation:
      | "new_operation"
      | "head_change"
      | "operation_end"
      | "explicit_clear"
      | "never";
    required: boolean;
    maxEmits: number;
    rendererMode: "document" | "app";
  };
  regex: FrontendRegexRule[];
  renderer?: {
    mode: "document" | "app";
    revision?: string;
    document?: string;
    scripts: string[];
    assets: { id: string; source: string }[];
    trustedLocalCode: boolean;
  };
  trustedLocalCode: boolean;
  fallback: "none" | "raw";
  diagnostic?: string;
}

export type ArtifactPayload =
  | string
  | number
  | boolean
  | null
  | ArtifactPayload[]
  | { [key: string]: ArtifactPayload };

export interface FrontendArtifactProjection {
  reply?: { chainId: string; eventId: number };
  recordId: string;
  worldId: string;
  operationId: string;
  playPresetId: string;
  playPresetRevision: string;
  requestId: string;
  requestAttempt: number;
  output: string;
  channel: string;
  key?: string;
  contentType:
    "text/plain" | "text/markdown" | "application/json" | "text/html";
  renderer?: string;
  rendererRevision?: string;
  payload: ArtifactPayload;
  projection: "append" | "replace" | "upsert" | "transient" | "hidden";
  save: "none" | "operation" | "commit";
  sequence: number;
  head: string;
  frontend: FrontendExtensionBundle;
}

export interface FrontendPlayerViewPanelProjection {
  panelId: string;
  worldId: string;
  preset?: { id: string; revision: string };
  lifecycle: "current_preset" | "current_view";
  source: { kind: "player_view"; viewId: string; itemIds?: string[] };
  authority: "committed_player_view_projection";
  head: string;
  channel: string;
  key: string;
  contentType: "application/json";
  payload: ArtifactPayload;
  projection: "upsert";
  diagnostics: {
    code: string;
    viewId?: string;
    itemId?: string;
    message: string;
  }[];
  frontend: FrontendExtensionBundle;
}

export interface RegexPipelineStep {
  order: number;
  scope: FrontendRegexScope;
  input: string;
  output: string;
  matches: number;
  status: "applied" | "skipped" | "fallback" | "failed";
  error?: string;
}

export interface RegexPipelineResult {
  original: string;
  final: string;
  steps: RegexPipelineStep[];
  fallback: boolean;
  failure: "none" | "fallback" | "fail";
  error?: string;
}

type ArtifactItemIdentity = Pick<
  FrontendArtifactProjection,
  | "worldId"
  | "playPresetId"
  | "requestId"
  | "channel"
  | "key"
  | "output"
  | "projection"
  | "recordId"
  | "frontend"
>;

function artifactItemKey(artifact: ArtifactItemIdentity): string {
  if (artifact.frontend.source === "player_view")
    return JSON.stringify([
      artifact.worldId,
      artifact.playPresetId,
      "player_view",
      artifact.output,
    ]);
  const keepsMultipleRecords =
    artifact.projection === "append" ||
    artifact.projection === "transient" ||
    artifact.projection === "hidden";
  return JSON.stringify([
    artifact.worldId,
    artifact.playPresetId,
    artifact.requestId,
    artifact.channel,
    artifact.key ?? "",
    artifact.output,
    artifact.projection,
    keepsMultipleRecords ? artifact.recordId : null,
  ]);
}

export function artifactInstanceKey(artifact: ArtifactItemIdentity): string {
  const base = artifactItemKey(artifact);
  const renderer = artifact.frontend.renderer;
  if (renderer?.mode === "app")
    return `${base}\0app\0${renderer.revision ?? "builtin"}`;
  return `${base}\0document`;
}

export function payloadToText(
  payload: ArtifactPayload,
  contentType: FrontendArtifactProjection["contentType"],
): string {
  if (contentType === "application/json")
    return JSON.stringify(payload, null, 2);
  return typeof payload === "string" ? payload : JSON.stringify(payload);
}

export function markdownToHtml(markdown: string): string {
  const escaped = escapeHtml(markdown.replace(/\r\n?/gu, "\n"));
  const lines = escaped.split("\n");
  const output: string[] = [];
  let listOpen = false;
  let codeFence: string | undefined;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line);
    if (fence !== null) {
      const marker = fence[1]!;
      const suffix = fence[2]!;
      if (codeFence === undefined) {
        if (marker.startsWith("~") || !suffix.includes("`")) codeFence = marker;
      } else if (marker.startsWith(codeFence) && suffix.trim() === "") {
        codeFence = undefined;
      }
    }
    const heading = /^(#{1,6})\s+(.*)$/u.exec(line);
    const list = /^[-*]\s+(.*)$/u.exec(line);
    if (list !== null) {
      if (!listOpen) {
        output.push("<ul>");
        listOpen = true;
      }
      output.push(`<li>${inlineMarkdown(list[1] ?? "")}</li>`);
      continue;
    }
    if (listOpen) {
      output.push("</ul>");
      listOpen = false;
    }
    if (heading !== null) {
      const level = heading[1]?.length ?? 1;
      output.push(`<h${level}>${inlineMarkdown(heading[2] ?? "")}</h${level}>`);
    } else if (line.trim() !== "") {
      const table =
        codeFence === undefined && fence === null
          ? markdownTableAt(lines, index)
          : undefined;
      if (table === undefined) {
        output.push(`<p>${inlineMarkdown(line)}</p>`);
      } else {
        output.push(table.html);
        index = table.nextLine - 1;
      }
    }
  }
  if (listOpen) output.push("</ul>");
  return output.join("\n");
}

function markdownTableAt(
  lines: string[],
  index: number,
): { html: string; nextLine: number } | undefined {
  const delimiter = lines[index + 1];
  if (delimiter === undefined || !/^[\t :|-]+$/u.test(delimiter)) return;
  const alignments = markdownTableCells(delimiter);
  if (!alignments?.every((cell) => /^:?-+:?$/u.test(cell))) return;
  const header = markdownTableCells(lines[index]!);
  if (header?.length !== alignments.length) return;

  const styles = alignments.map((cell) => {
    if (cell.endsWith(":"))
      return cell.startsWith(":")
        ? ' style="text-align:center"'
        : ' style="text-align:right"';
    return cell.startsWith(":") ? ' style="text-align:left"' : "";
  });
  const headings = header
    .map(
      (cell, column) =>
        `<th scope="col"${styles[column]!}>${inlineMarkdown(cell)}</th>`,
    )
    .join("");
  const rows: string[] = [];
  let nextLine = index + 2;
  for (; nextLine < lines.length; nextLine += 1) {
    const row = markdownTableCells(lines[nextLine]!);
    if (row === undefined || row.length > header.length) break;
    const cells = row
      .map(
        (cell, column) => `<td${styles[column]!}>${inlineMarkdown(cell)}</td>`,
      )
      .join("");
    rows.push(`<tr>${cells}</tr>`);
  }
  const body = rows.length === 0 ? "" : `<tbody>${rows.join("\n")}</tbody>`;
  return {
    html: `<div class="artifact-markdown-table"><table><thead><tr>${headings}</tr></thead>${body}</table></div>`,
    nextLine,
  };
}

function markdownTableCells(line: string): string[] | undefined {
  if (
    !line.includes("|") ||
    /^(?: {4}| {0,3}(?:\t|`{3,}|~{3,}|&gt;|#{1,6}\s|[-+*]\s|\d{1,9}[.)]\s))/u.test(
      line,
    )
  )
    return;
  const cells: string[] = [];
  let start = 0;
  // Skip escaped delimiters and the code spans handled by inlineMarkdown.
  for (const match of line.matchAll(/\\[\\|`]|`[^`]+`|\|/gu)) {
    if (match[0] !== "|") continue;
    cells.push(line.slice(start, match.index).trim());
    start = match.index + 1;
  }
  if (cells.length === 0) return;
  if (cells[0] === "") cells.shift();
  const last = line.slice(start).trim();
  if (last !== "") cells.push(last);
  return cells.length === 0
    ? undefined
    : cells.map((cell) => cell.replaceAll("\\|", "|"));
}

export function applyRegexPipeline(input: {
  payload: ArtifactPayload;
  contentType: FrontendArtifactProjection["contentType"];
  rules: FrontendRegexRule[];
  maxOutputBytes?: number;
  maxDomCharacters?: number;
  maxRules?: number;
  maxTransformations?: number;
}): RegexPipelineResult {
  const maxRules = input.maxRules ?? 256;
  const maxTransformations = input.maxTransformations ?? 1_024;
  const maxOutputBytes = input.maxOutputBytes ?? 4 * 1024 * 1024;
  const maxDomCharacters = input.maxDomCharacters ?? 1_000_000;
  const original = payloadToText(input.payload, input.contentType);
  const initialMarkdownHtml =
    input.contentType === "text/markdown" ? markdownToHtml(original) : "";
  if (
    new TextEncoder().encode(original).byteLength > maxOutputBytes ||
    initialMarkdownHtml.length > maxDomCharacters
  )
    return {
      original,
      final: original,
      steps: [],
      fallback: true,
      failure: "fallback",
      error: uiText("artifact 内容超过宿主渲染上限"),
    };
  if (input.rules.length > maxRules)
    return {
      original,
      final: original,
      steps: [],
      fallback: true,
      failure: "fallback",
      error: uiText("正则规则数量超过宿主上限"),
    };
  const rules = [...input.rules].sort(
    (left, right) => left.order - right.order,
  );
  let raw = original;
  let structured = input.contentType === "application/json" ? original : raw;
  let markdownHtml =
    input.contentType === "text/markdown" ? initialMarkdownHtml : raw;
  let markdownTouched = false;
  const steps: RegexPipelineStep[] = [];
  let transformations = 0;
  let failure: RegexPipelineResult["failure"] = "none";
  for (const rule of rules) {
    if (rule.enabled === false) continue;
    const current =
      rule.scope === "raw_text"
        ? raw
        : rule.scope === "structured_payload"
          ? structured
          : markdownHtml;
    let matches = 0;
    try {
      if (
        rule.scope === "markdown_html" &&
        input.contentType !== "text/markdown"
      ) {
        steps.push({
          order: rule.order,
          scope: rule.scope,
          input: current,
          output: current,
          matches: 0,
          status: "skipped",
          error: uiText("markdown_html 规则只作用于 Markdown 转换后的 HTML"),
        });
        continue;
      }
      const expression = new RegExp(
        rule.pattern,
        rule.flags.includes("g") ? rule.flags : `${rule.flags}g`,
      );
      const next = current.replace(expression, (...args: unknown[]) => {
        if (matches >= rule.maxMatches)
          return typeof args[0] === "string" ? args[0] : "";
        matches += 1;
        transformations += 1;
        return replacementText(rule.replace, args, current);
      });
      if (transformations > maxTransformations)
        throw new Error(uiText("正则转换次数超过宿主上限"));
      if (new TextEncoder().encode(next).byteLength > maxOutputBytes)
        throw new Error(uiText("正则输出超过宿主字节上限"));
      if (rule.scope === "markdown_html" && next.length > maxDomCharacters)
        throw new Error(uiText("Markdown HTML DOM 大小超过宿主上限"));
      if (rule.scope === "raw_text") {
        raw = next;
        if (!markdownTouched && input.contentType === "text/markdown") {
          markdownHtml = markdownToHtml(raw);
          if (markdownHtml.length > maxDomCharacters)
            throw new Error(uiText("Markdown HTML DOM 大小超过宿主上限"));
        }
      } else if (rule.scope === "structured_payload") structured = next;
      else {
        markdownHtml = next;
        markdownTouched = true;
      }
      steps.push({
        order: rule.order,
        scope: rule.scope,
        input: current,
        output: next,
        matches,
        status: "applied",
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : uiText("正则执行失败");
      if (rule.errorPolicy === "skip") {
        steps.push({
          order: rule.order,
          scope: rule.scope,
          input: current,
          output: current,
          matches,
          status: "skipped",
          error: message,
        });
      } else if (rule.errorPolicy === "fallback") {
        steps.push({
          order: rule.order,
          scope: rule.scope,
          input: current,
          output: original,
          matches,
          status: "fallback",
          error: message,
        });
        failure = "fallback";
        break;
      } else {
        steps.push({
          order: rule.order,
          scope: rule.scope,
          input: current,
          output: current,
          matches,
          status: "failed",
          error: message,
        });
        failure = "fail";
        break;
      }
    }
  }
  const final =
    failure !== "none"
      ? original
      : input.contentType === "text/markdown"
        ? markdownHtml
        : input.contentType === "application/json"
          ? structured
          : raw;
  return {
    original,
    final,
    steps,
    fallback: failure !== "none",
    failure,
    ...(failure === "fallback"
      ? { error: uiText("正则规则失败，实例显示 raw artifact（可恢复）") }
      : failure === "fail"
        ? { error: uiText("正则规则失败，实例进入错误状态并显示 raw artifact") }
        : {}),
  };
}

export function buildDocumentSrcDoc(
  content: string,
  contentType: FrontendArtifactProjection["contentType"],
  renderer?: NonNullable<FrontendExtensionBundle["renderer"]>,
  payload?: ArtifactPayload,
): string {
  if (renderer?.mode === "document" && renderer.document !== undefined)
    return withRendererStyles(
      buildDocumentTemplateSrcDoc({
        template: renderer.document,
        content,
        contentType,
        ...(payload === undefined ? {} : { payload }),
      }),
      renderer,
    );
  if (contentType === "text/html") return withRendererStyles(content, renderer);
  const tableStyles =
    contentType === "text/markdown"
      ? ".artifact-markdown-table{max-width:100%;overflow-x:auto}.artifact-markdown-table table{width:100%;border-collapse:collapse}.artifact-markdown-table :is(th,td){border:1px solid #b8b8b8;padding:.25rem .45rem;text-align:left;vertical-align:top;overflow-wrap:anywhere}"
      : "";
  return withRendererStyles(
    `<!doctype html><meta charset="utf-8"><style>body{font:15px/1.6 system-ui,sans-serif;margin:1rem;color:#202020}pre{white-space:pre-wrap}code{font-family:ui-monospace,monospace}${tableStyles}</style><main>${contentType === "text/markdown" ? content : `<pre>${escapeHtml(content)}</pre>`}</main>`,
    renderer,
  );
}

/**
 * A document renderer is a trusted local HTML template with explicit markers.
 * `<!-- narraeon:content -->` is required exactly once.  The optional
 * `<!-- narraeon:payload -->` marker receives JSON in a non-executable script
 * element.  No implicit selector or arbitrary host DOM mutation is allowed.
 */
export function buildDocumentTemplateSrcDoc(input: {
  template: string;
  content: string;
  contentType: FrontendArtifactProjection["contentType"];
  payload?: ArtifactPayload;
}): string {
  const contentMarker = "<!-- narraeon:content -->";
  const payloadMarker = "<!-- narraeon:payload -->";
  if (countOccurrences(input.template, contentMarker) !== 1)
    throw new Error(
      uiText("document renderer 必须包含唯一 narraeon:content marker"),
    );
  const contentMarkup =
    input.contentType === "text/html"
      ? input.content
      : input.contentType === "text/markdown"
        ? input.content
        : `<pre>${escapeHtml(input.content)}</pre>`;
  let output = input.template.replace(contentMarker, () => contentMarkup);
  if (output.includes(payloadMarker)) {
    const serialized = JSON.stringify(input.payload ?? null).replace(
      /</gu,
      "\\u003c",
    );
    output = output.replace(
      payloadMarker,
      () =>
        `<script type="application/json" data-narraeon-payload>${serialized}</script>`,
    );
  }
  return output;
}

function withRendererStyles(
  source: string,
  renderer: FrontendExtensionBundle["renderer"],
): string {
  const styles = (renderer?.assets ?? [])
    .filter((asset) => asset.id.endsWith(".css"))
    .map((asset) => `<style>${asset.source.replaceAll("<", "\\3c ")}</style>`)
    .join("");
  if (styles === "") return source;
  const headClose = /<\/head\s*>/iu.exec(source);
  if (headClose === null) return appendBeforeBodyClose(source, styles);
  const at = headClose.index;
  return `${source.slice(0, at)}${styles}${source.slice(at)}`;
}

export function buildAppSrcDoc(input: {
  renderer: NonNullable<FrontendExtensionBundle["renderer"]>;
  instanceId: string;
  nonce: string;
}): string {
  const source = withRendererStyles(
    input.renderer.document ?? "<main></main>",
    input.renderer,
  );
  const scripts = input.renderer.scripts
    .map(
      (script) =>
        `<script>${script.replace(/<\/script/giu, "<\\/script")}</script>`,
    )
    .join("");
  const assetMetadata = JSON.stringify(
    Object.fromEntries(
      input.renderer.assets.map(({ id, source }) => [id, source]),
    ),
  ).replace(/</gu, "\\u003c");
  const instance = JSON.stringify(input.instanceId);
  const nonce = JSON.stringify(input.nonce);
  const bootstrap = `<script>(function(){var send=function(message){parent.postMessage(message,"*")};window.addEventListener("error",function(event){send({namespace:"${extensionBridgeNamespace}",type:"bridge.event",instanceId:${instance},nonce:${nonce},event:"diagnostic",payload:{message:String(event.message||"Extension script error")}})});window.addEventListener("unhandledrejection",function(event){send({namespace:"${extensionBridgeNamespace}",type:"bridge.event",instanceId:${instance},nonce:${nonce},event:"diagnostic",payload:{message:String(event.reason||"Extension Promise error")}})})})();</script>`;
  const metadata = `<meta name="narraeon-extension" content="local-trusted"><script>document.documentElement.dataset.narraeonInstance=${instance};document.documentElement.dataset.narraeonNonce=${nonce};window.__NARRAEON_ASSETS__=${assetMetadata};</script>`;
  const injected = `${bootstrap}${metadata}`;
  const ready = `<script>parent.postMessage({namespace:"${extensionBridgeNamespace}",type:"bridge.ready",instanceId:${instance},nonce:${nonce}},"*");</script>`;
  return appendBeforeBodyClose(
    injectIntoHead(source, injected, ""),
    `${scripts}${ready}`,
  );
}

function appendBeforeBodyClose(source: string, markup: string): string {
  const close = /<\/body\s*>/iu.exec(source);
  if (close === null) return `${source}${markup}`;
  const at = close.index ?? source.length;
  return `${source.slice(0, at)}${markup}${source.slice(at)}`;
}

function injectIntoHead(
  source: string,
  beforeAuthorScripts: string,
  scripts: string,
): string {
  const headOpen = /<head(?:\s[^>]*)?>/iu.exec(source);
  if (headOpen !== null) {
    const at = (headOpen.index ?? 0) + headOpen[0].length;
    return `${source.slice(0, at)}${beforeAuthorScripts}${scripts}${source.slice(at)}`;
  }
  const htmlOpen = /<html(?:\s[^>]*)?>/iu.exec(source);
  if (htmlOpen !== null) {
    const at = (htmlOpen.index ?? 0) + htmlOpen[0].length;
    return `${source.slice(0, at)}<head>${beforeAuthorScripts}${scripts}</head>${source.slice(at)}`;
  }
  return `<!doctype html><html><head>${beforeAuthorScripts}${scripts}</head><body>${source}</body></html>`;
}

function countOccurrences(value: string, needle: string): number {
  return value.split(needle).length - 1;
}

export const extensionBridgeNamespace = "narraeon.extension.v1" as const;

export type { ArtifactMountName } from "./playPresetEditorLabels.ts";

export type ExtensionBridgeCommand =
  | "read_channel"
  | "read_player_view"
  | "read_story"
  | "composer.set_draft"
  | "panel.close"
  | "panel.refresh"
  | "diagnostic";

export interface ExtensionBridgeMessage {
  namespace: typeof extensionBridgeNamespace;
  command: ExtensionBridgeCommand;
  instanceId: string;
  nonce: string;
  requestId?: string;
  payload?: unknown;
}

export interface ExtensionBridgeResponse {
  namespace: typeof extensionBridgeNamespace;
  type: "bridge.response";
  requestId: string;
  instanceId: string;
  nonce: string;
  ok: boolean;
  payload?: unknown;
  error?: string;
}

export interface ExtensionBridgeReadyMessage {
  namespace: typeof extensionBridgeNamespace;
  type: "bridge.ready";
  instanceId: string;
  nonce: string;
}

interface ExtensionBridgeEventMessage {
  namespace: typeof extensionBridgeNamespace;
  type: "bridge.event";
  event: "diagnostic";
  instanceId: string;
  nonce: string;
  payload?: unknown;
}

export function isExtensionBridgeMessage(
  value: unknown,
  expected: { instanceId: string; nonce: string },
): value is ExtensionBridgeMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Partial<ExtensionBridgeMessage>;
  const requestCommands = [
    "read_channel",
    "read_player_view",
    "read_story",
    "composer.set_draft",
    "panel.close",
    "panel.refresh",
  ];
  return (
    message.namespace === extensionBridgeNamespace &&
    typeof message.command === "string" &&
    [
      "read_channel",
      "read_player_view",
      "read_story",
      "composer.set_draft",
      "panel.close",
      "panel.refresh",
      "diagnostic",
    ].includes(message.command) &&
    message.instanceId === expected.instanceId &&
    message.nonce === expected.nonce &&
    (requestCommands.includes(message.command)
      ? typeof message.requestId === "string" && message.requestId.length > 0
      : message.requestId === undefined ||
        typeof message.requestId === "string")
  );
}

export function isExtensionBridgeReadyMessage(
  value: unknown,
  expected: { instanceId: string; nonce: string },
): value is ExtensionBridgeReadyMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Partial<ExtensionBridgeReadyMessage>;
  return (
    message.namespace === extensionBridgeNamespace &&
    message.type === "bridge.ready" &&
    message.instanceId === expected.instanceId &&
    message.nonce === expected.nonce
  );
}

function isExtensionBridgeEventMessage(
  value: unknown,
  expected: { instanceId: string; nonce: string },
): value is ExtensionBridgeEventMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Partial<ExtensionBridgeEventMessage>;
  return (
    message.namespace === extensionBridgeNamespace &&
    message.type === "bridge.event" &&
    message.event === "diagnostic" &&
    message.instanceId === expected.instanceId &&
    message.nonce === expected.nonce
  );
}

export function isExtensionBridgeResponse(
  value: unknown,
): value is ExtensionBridgeResponse {
  if (typeof value !== "object" || value === null) return false;
  const response = value as Partial<ExtensionBridgeResponse>;
  return (
    response.namespace === extensionBridgeNamespace &&
    response.type === "bridge.response" &&
    typeof response.requestId === "string" &&
    response.requestId.length > 0 &&
    typeof response.instanceId === "string" &&
    typeof response.nonce === "string" &&
    typeof response.ok === "boolean"
  );
}

export interface ArtifactExtensionHostProps {
  extensions?: FrontendArtifactExtensionSummary[];
  worldId: string;
  artifacts: FrontendArtifactProjection[];
  playerViewPanels?: FrontendPlayerViewPanelProjection[];
  playerViews: { views: unknown[] };
  showTechnicalInfo?: boolean;
  /** Generic interaction gate used while the owning composer is submitting. */
  interactionDisabled?: boolean;
  onSetComposerDraft: (text: string, action?: V1PlayerActionInput) => void;
  readStory?: (() => readonly StoryPresentationItem[]) | undefined;
  onRefresh: () => void | Promise<void>;
  onOpenScriptPermissions?: ((opener: HTMLButtonElement) => void) | undefined;
  onBridgeEvent?: (recordId: string, event: string) => void;
  children?: ReactNode;
}

export { mountOrder } from "./playPresetEditorLabels.ts";

interface ArtifactExtensionContextValue extends ArtifactExtensionHostProps {
  interactionDisabled: boolean;
  byMount: Map<ArtifactMountName, FrontendArtifactProjection[]>;
  unambiguousRequestNames: ReadonlyMap<string, string>;
  hostId: string;
  folds: ReadonlyMap<string, boolean>;
  setFoldOpen: (keys: string | readonly string[], open: boolean) => void;
  disabled: Set<string>;
  errors: Map<string, string>;
  bridgeEvents: Map<string, string[]>;
  disable: (key: string) => void;
  enable: (key: string) => void;
  error: (key: string, message: string) => void;
  bridgeEvent: (key: string, recordId: string, event: string) => void;
}

const ArtifactExtensionContext =
  createContext<ArtifactExtensionContextValue | null>(null);

export function ArtifactExtensionHost({
  worldId,
  artifacts,
  extensions = [],
  playerViewPanels = [],
  playerViews,
  showTechnicalInfo = true,
  interactionDisabled = false,
  onSetComposerDraft,
  readStory,
  onRefresh,
  onOpenScriptPermissions,
  onBridgeEvent,
  children,
}: ArtifactExtensionHostProps): React.JSX.Element {
  const hostId = useId();
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  const setFoldOpen = useCallback(
    (keys: string | readonly string[], open: boolean) => {
      setFolds((current) => {
        const next = new Map(current);
        for (const key of typeof keys === "string" ? [keys] : keys)
          next.set(key, open);
        return next;
      });
    },
    [],
  );
  const [disabled, setDisabled] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Map<string, string>>(() => new Map());
  const [bridgeEvents, setBridgeEvents] = useState<Map<string, string[]>>(
    () => new Map(),
  );
  const byMount = useMemo(() => {
    const grouped = new Map<
      (typeof mountOrder)[number],
      FrontendArtifactProjection[]
    >();
    for (const mount of mountOrder) grouped.set(mount, []);
    const entries = [
      ...artifacts,
      ...playerViewPanels.map(playerViewPanelAsArtifact),
    ];
    for (const artifact of entries) {
      const mount =
        artifact.frontend.mount ??
        (artifact.frontend.fallback === "raw" ? "debug" : undefined);
      if (mount === undefined) continue;
      if (artifact.projection === "hidden" && mount !== "debug") continue;
      grouped.get(mount)?.push(artifact);
    }
    return grouped;
  }, [artifacts, playerViewPanels]);
  const unambiguousRequestNames = useMemo(() => {
    const outputs = new Map<string, Set<string>>();
    for (const { requestId, output } of artifacts) {
      const matching = outputs.get(requestId) ?? new Set<string>();
      matching.add(output);
      outputs.set(requestId, matching);
    }
    const names = new Map<string, string>();
    for (const extension of extensions)
      for (const { requestId, displayName } of extension.requests ?? [])
        if (outputs.get(requestId)?.size === 1)
          names.set(requestId, displayName);
    return names;
  }, [artifacts, extensions]);
  const value = useMemo<ArtifactExtensionContextValue>(
    () => ({
      worldId,
      artifacts,
      extensions,
      playerViewPanels,
      playerViews,
      showTechnicalInfo,
      interactionDisabled,
      onSetComposerDraft,
      readStory,
      onRefresh,
      onOpenScriptPermissions,
      ...(onBridgeEvent === undefined ? {} : { onBridgeEvent }),
      children,
      byMount,
      unambiguousRequestNames,
      hostId,
      folds,
      setFoldOpen,
      disabled,
      errors,
      bridgeEvents,
      disable: (key) => setDisabled((current) => new Set(current).add(key)),
      enable: (key) => {
        setDisabled((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
        setErrors((current) => {
          const next = new Map(current);
          next.delete(key);
          return next;
        });
      },
      error: (key, message) =>
        setErrors((current) => new Map(current).set(key, message)),
      bridgeEvent: (key, recordId, event) => {
        setBridgeEvents((current) => {
          const next = new Map(current);
          next.set(key, [...(next.get(key) ?? []), event]);
          return next;
        });
        onBridgeEvent?.(recordId, event);
      },
    }),
    [
      artifacts,
      extensions,
      bridgeEvents,
      byMount,
      children,
      disabled,
      errors,
      folds,
      hostId,
      onBridgeEvent,
      onRefresh,
      onOpenScriptPermissions,
      onSetComposerDraft,
      readStory,
      playerViews,
      playerViewPanels,
      showTechnicalInfo,
      interactionDisabled,
      setFoldOpen,
      unambiguousRequestNames,
      worldId,
    ],
  );
  return (
    <ArtifactExtensionContext.Provider value={value}>
      {children}
    </ArtifactExtensionContext.Provider>
  );
}

type StoryReply = NonNullable<FrontendArtifactProjection["reply"]>;

function storyReplyBodyId(hostId: string, reply: StoryReply): string {
  return `${hostId}-story-${encodeURIComponent(reply.chainId)}-${reply.eventId}`;
}

function visibleStoryBodies(
  hostId: string,
  entries: FrontendArtifactProjection[],
  timeline: readonly V1PlayTimelineItem[],
): Set<string> {
  const timelineBodies = new Set(
    timeline.flatMap((item) =>
      item.kind === "event" &&
      item.event.kind === "assistant" &&
      item.event.committedHead !== undefined &&
      (item.event.status === "streaming" ||
        assistantResponseKind(item.event) === "narrative")
        ? [
            storyReplyBodyId(hostId, {
              chainId: item.chainId,
              eventId: item.event.id,
            }),
          ]
        : [],
    ),
  );
  return new Set(
    entries.flatMap(({ reply }) => {
      if (reply === undefined) return [];
      const id = storyReplyBodyId(hostId, reply);
      return timelineBodies.has(id) ? [id] : [];
    }),
  );
}

function artifactName(
  artifact: FrontendArtifactProjection,
  requestName: string | undefined,
): string {
  if (
    artifact.frontend.source === "player_view" &&
    isRecord(artifact.payload) &&
    typeof artifact.payload.title === "string"
  )
    return artifact.payload.title;
  return artifact.frontend.displayName ?? requestName ?? artifact.output;
}

function needsPlayerViewAuthorization(
  artifact: FrontendArtifactProjection,
): boolean {
  return (
    artifact.frontend.source === "player_view" &&
    artifact.frontend.lifecycle === "current_view" &&
    artifact.frontend.renderer?.mode === "app" &&
    !artifact.frontend.trustedLocalCode
  );
}

function rendersNativePlayerView(
  artifact: FrontendArtifactProjection,
): boolean {
  return (
    artifact.frontend.source === "player_view" &&
    (artifact.frontend.renderer === undefined ||
      needsPlayerViewAuthorization(artifact)) &&
    artifact.frontend.fallback === "none"
  );
}

function mountFoldKey(worldId: string, mount: ArtifactMountName): string {
  return JSON.stringify([worldId, mount]);
}

function extensionItemFoldKey(
  worldId: string,
  mount: ArtifactMountName,
  artifact: FrontendArtifactProjection,
  reply?: StoryReply,
): string {
  return JSON.stringify([
    worldId,
    mount,
    reply?.chainId,
    reply?.eventId,
    artifactItemKey(artifact),
  ]);
}

export function SidebarFoldActions({
  hasPlayerViews,
  onFoldPlayerViews,
}: {
  hasPlayerViews: boolean;
  onFoldPlayerViews: (open: boolean) => void;
}): React.JSX.Element | null {
  const context = useContext(ArtifactExtensionContext);
  const entries = context?.byMount.get("sidebar") ?? [];
  const extensionEntries = entries.filter(
    (artifact) => !rendersNativePlayerView(artifact),
  );
  if (!hasPlayerViews && entries.length === 0) return null;

  function setOpen(open: boolean): void {
    onFoldPlayerViews(open);
    if (context !== null && extensionEntries.length > 0) {
      const { worldId } = context;
      context.setFoldOpen(
        [
          mountFoldKey(worldId, "sidebar"),
          ...extensionEntries.map((artifact) =>
            extensionItemFoldKey(worldId, "sidebar", artifact),
          ),
        ],
        open,
      );
    }
  }

  return (
    <div className="world-rail-fold-actions">
      <button type="button" onClick={() => setOpen(true)}>
        {uiText("全部展开")}
      </button>
      <button type="button" onClick={() => setOpen(false)}>
        {uiText("全部收起")}
      </button>
    </div>
  );
}

interface OverlayLauncher {
  container: HTMLElement | null;
  closeMenu: () => void;
  menuButton?: RefObject<HTMLButtonElement | null> | undefined;
}

export function ArtifactExtensionMount({
  mount,
  reply,
  overlayLauncher,
  storyTimeline,
  preview = false,
}: {
  mount: ArtifactMountName;
  reply?: StoryReply;
  overlayLauncher?: OverlayLauncher;
  /** The story's single control also covers attachments on these loaded replies. */
  storyTimeline?: readonly V1PlayTimelineItem[] | undefined;
  preview?: boolean;
}): React.JSX.Element | null {
  const context = useContext(ArtifactExtensionContext);
  const id = useId();
  const groupButton = useRef<HTMLButtonElement>(null);
  if (context === null)
    throw new Error(
      uiText("ArtifactExtensionMount 必须位于 ArtifactExtensionHost 内"),
    );
  const mountedEntries = context.byMount.get(mount) ?? [];
  const entriesAtLocation = mountedEntries.filter(
    (artifact) =>
      mount !== "story" ||
      (reply === undefined
        ? artifact.frontend.source === "player_view" ||
          (preview && artifact.reply === undefined)
        : artifact.reply?.chainId === reply.chainId &&
          artifact.reply.eventId === reply.eventId),
  );
  const nativeEntries = entriesAtLocation.filter(rendersNativePlayerView);
  const entries = entriesAtLocation.filter(
    (artifact) => !rendersNativePlayerView(artifact),
  );
  const storyBodyIds =
    mount === "story" && storyTimeline !== undefined && reply === undefined
      ? visibleStoryBodies(context.hostId, mountedEntries, storyTimeline)
      : new Set<string>();
  const managedEntries =
    storyBodyIds.size === 0
      ? entries
      : mountedEntries.filter(
          (artifact) =>
            (artifact.frontend.source === "player_view" &&
              !rendersNativePlayerView(artifact)) ||
            (artifact.reply !== undefined &&
              storyBodyIds.has(
                storyReplyBodyId(context.hostId, artifact.reply),
              )),
        );
  const progress = new Map<string, { name: string; state: string }>();
  if (mount !== "story" && mount !== "debug")
    for (const extension of context.extensions ?? [])
      for (const request of extension.requests ?? []) {
        if (
          !request.mounts.includes(mount) ||
          extension.status === "superseded"
        )
          continue;
        const hasResult = context.artifacts.some(
          (artifact) => artifact.requestId === request.requestId,
        );
        const state =
          request.status === "failed"
            ? "生成失败"
            : request.status === "completed"
              ? "已更新"
              : extension.status === "running"
                ? hasResult
                  ? "更新中"
                  : "生成中"
                : "生成未完成";
        progress.set(request.requestId, { name: request.displayName, state });
      }

  if (
    managedEntries.length === 0 &&
    nativeEntries.length === 0 &&
    progress.size === 0
  )
    return null;
  const groupKey = mountFoldKey(context.worldId, mount);
  const isComposerMount =
    mount === "composer_above" || mount === "composer_below";
  const groupOpen =
    mount === "overlay" ||
    (context.folds.get(groupKey) ?? (preview || !isComposerMount));
  const hasGroupControl =
    mount !== "overlay" && reply === undefined && managedEntries.length > 0;
  const bodyId =
    reply === undefined ? id : storyReplyBodyId(context.hostId, reply);
  const groupLabel = uiText("扩展面板 · {position}", {
    position: mountLabel(mount),
  });
  const nameFor = (artifact: FrontendArtifactProjection) =>
    artifactName(
      artifact,
      context.unambiguousRequestNames.get(artifact.requestId),
    );
  const names = new Set(managedEntries.map(nameFor));
  const groupSummary = [
    ...names,
    ...Array.from(progress.values())
      .filter(({ state }) => state !== "已更新")
      .map(({ name, state }) =>
        names.has(name) ? uiText(state) : `${name} · ${uiText(state)}`,
      ),
  ].join(" · ");
  const renderEntry = (artifact: FrontendArtifactProjection) => {
    const key = artifactInstanceKey(artifact);
    const foldKey = extensionItemFoldKey(
      context.worldId,
      mount,
      artifact,
      reply,
    );
    const open = context.folds.get(foldKey) ?? true;
    return (
      <ArtifactExtensionInstance
        key={key}
        artifact={artifact}
        fold={
          rendersNativePlayerView(artifact)
            ? undefined
            : {
                name: nameFor(artifact),
                open,
                onToggle: () => context.setFoldOpen(foldKey, !open),
              }
        }
        worldId={context.worldId}
        channelArtifacts={context.artifacts.filter(
          ({ channel }) => channel === artifact.channel,
        )}
        playerViews={context.playerViews.views}
        interactionDisabled={context.interactionDisabled}
        disabled={context.disabled.has(key)}
        error={context.errors.get(key)}
        events={
          context.showTechnicalInfo ? (context.bridgeEvents.get(key) ?? []) : []
        }
        onDisable={() => context.disable(key)}
        onEnable={() => context.enable(key)}
        onError={(message) => context.error(key, message)}
        onBridgeEvent={(event) =>
          context.bridgeEvent(key, artifact.recordId, event)
        }
        onSetComposerDraft={context.onSetComposerDraft}
        readStory={context.readStory}
        onRefresh={context.onRefresh}
        onOpenScriptPermissions={context.onOpenScriptPermissions}
      />
    );
  };
  const content = (
    <div
      className={`artifact-extension-mount artifact-extension-mount-${mount}`}
      data-extension-mount={mount}
      onKeyDown={
        isComposerMount && groupOpen && hasGroupControl
          ? (event) => {
              if (event.key !== "Escape" || event.defaultPrevented) return;
              event.preventDefault();
              context.setFoldOpen(groupKey, false);
              groupButton.current?.focus();
            }
          : undefined
      }
    >
      {hasGroupControl ? (
        <button
          ref={groupButton}
          type="button"
          className="artifact-extension-group-toggle"
          aria-label={groupLabel}
          aria-describedby={groupOpen ? undefined : `${id}-summary`}
          aria-expanded={groupOpen}
          aria-controls={[
            ...(entries.length > 0 ? [bodyId] : []),
            ...storyBodyIds,
          ].join(" ")}
          onClick={() => context.setFoldOpen(groupKey, !groupOpen)}
        >
          <span aria-hidden="true">{groupOpen ? "▾" : "▸"}</span>
          <span className="artifact-extension-group-label">{groupLabel}</span>
          {groupOpen ? null : (
            <span
              className="artifact-extension-group-summary"
              id={`${id}-summary`}
              title={groupSummary}
            >
              {groupSummary}
            </span>
          )}
        </button>
      ) : null}
      {entries.length > 0 || progress.size > 0 ? (
        <div
          id={bodyId}
          className="artifact-extension-group-content"
          hidden={entries.length > 0 && !groupOpen}
          role={isComposerMount && entries.length > 0 ? "region" : undefined}
          aria-label={
            isComposerMount && entries.length > 0 ? groupLabel : undefined
          }
          tabIndex={isComposerMount && entries.length > 0 ? 0 : undefined}
        >
          {[...progress].map(([requestId, item]) => (
            <p
              key={requestId}
              role="status"
              className="artifact-generation-status"
            >
              {item.name} · {uiText(item.state)}
            </p>
          ))}
          {entries.map(renderEntry)}
        </div>
      ) : null}
      {nativeEntries.map(renderEntry)}
    </div>
  );
  return mount === "overlay" ? (
    <ArtifactOverlay launcher={overlayLauncher}>{content}</ArtifactOverlay>
  ) : (
    content
  );
}

function ArtifactOverlay({
  children,
  launcher,
}: {
  children: ReactNode;
  launcher?: OverlayLauncher | undefined;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const label = uiText("浮层");
  function closeAndFocus() {
    setOpen(false);
    (launcher?.menuButton?.current ?? triggerRef.current)?.focus({
      preventScroll: true,
    });
  }
  useAndroidBack(open, closeAndFocus);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    if (!open) {
      if (panel.popover === "manual") panel.hidePopover?.();
      return;
    }
    // Use the top layer where available. Older Android WebViews use the fixed panel.
    panel.showPopover?.();
    closeRef.current?.focus({ preventScroll: true });
    function dismissOutside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !panel?.contains(event.target) &&
        !triggerRef.current?.contains(event.target)
      )
        setOpen(false);
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () =>
      document.removeEventListener("pointerdown", dismissOutside, true);
  }, [open]);

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      aria-controls={id}
      aria-expanded={open}
      onClick={(event) => {
        if (open) {
          closeAndFocus();
          return;
        }
        launcher?.closeMenu();
        event.currentTarget.focus({ preventScroll: true });
        setHasOpened(true);
        setOpen(true);
      }}
    >
      {label}
    </button>
  );

  return (
    <>
      {launcher?.container
        ? createPortal(trigger, launcher.container)
        : trigger}
      <section
        ref={panelRef}
        className="artifact-overlay"
        id={id}
        popover={
          typeof HTMLElement !== "undefined" &&
          typeof HTMLElement.prototype.showPopover === "function"
            ? "manual"
            : undefined
        }
        hidden={!open}
        role="dialog"
        aria-labelledby={`${id}-title`}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          closeAndFocus();
        }}
      >
        <header>
          <h2 id={`${id}-title`}>{label}</h2>
          <button
            ref={closeRef}
            type="button"
            tabIndex={0}
            onClick={closeAndFocus}
          >
            {uiText("关闭")}
          </button>
        </header>
        {hasOpened ? children : null}
      </section>
    </>
  );
}

function playerViewPanelAsArtifact(
  panel: FrontendPlayerViewPanelProjection,
): FrontendArtifactProjection {
  return {
    recordId: `player-view:${panel.panelId}`,
    worldId: panel.worldId,
    operationId: `player-view:${panel.panelId}`,
    playPresetId: panel.preset?.id ?? "world-view",
    playPresetRevision: panel.preset?.revision ?? panel.head,
    requestId: "player_view",
    requestAttempt: 0,
    output: panel.panelId,
    channel: panel.channel,
    key: panel.key,
    contentType: panel.contentType,
    payload: panel.payload,
    projection: panel.projection,
    save: "none",
    sequence: 0,
    head: panel.head,
    frontend: panel.frontend,
  };
}

function ArtifactExtensionInstance({
  artifact,
  fold,
  worldId,
  channelArtifacts,
  playerViews,
  interactionDisabled,
  disabled,
  error,
  events,
  onDisable,
  onEnable,
  onError,
  onBridgeEvent,
  onSetComposerDraft,
  readStory,
  onRefresh,
  onOpenScriptPermissions,
}: {
  artifact: FrontendArtifactProjection;
  fold: { name: string; open: boolean; onToggle: () => void } | undefined;
  worldId: string;
  channelArtifacts: FrontendArtifactProjection[];
  playerViews: unknown[];
  interactionDisabled: boolean;
  disabled: boolean;
  error: string | undefined;
  events: string[];
  onDisable: () => void;
  onEnable: () => void;
  onError: (message: string) => void;
  onBridgeEvent: (message: string) => void;
  onSetComposerDraft: (text: string, action?: V1PlayerActionInput) => void;
  readStory?: (() => readonly StoryPresentationItem[]) | undefined;
  onRefresh: () => void | Promise<void>;
  onOpenScriptPermissions?: ((opener: HTMLButtonElement) => void) | undefined;
}): React.JSX.Element {
  const bodyId = useId();
  const instanceKey = artifactInstanceKey(artifact);
  const instanceId = `extension-${hashForDom(instanceKey)}`;
  const [lifecycle, setLifecycle] = useState(() => ({
    epoch: 0,
    nonce: randomNonce(),
  }));
  const nonce = lifecycle.nonce;
  const [childReady, setChildReady] = useState(false);
  const pipeline = useMemo(
    () =>
      applyRegexPipeline({
        payload: artifact.payload,
        contentType: artifact.contentType,
        rules: artifact.frontend.regex,
      }),
    [artifact.contentType, artifact.frontend.regex, artifact.payload],
  );
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const renderer = artifact.frontend.renderer;
  const isApp = renderer?.mode === "app";
  const content = pipeline.final;
  const renderedDocument = useMemo(() => {
    try {
      return {
        srcDoc:
          isApp && renderer !== undefined
            ? buildAppSrcDoc({ renderer, instanceId, nonce })
            : buildDocumentSrcDoc(
                content,
                artifact.contentType,
                renderer,
                artifact.payload,
              ),
        error: undefined,
      };
    } catch (reason: unknown) {
      return {
        srcDoc: "",
        error:
          reason instanceof Error
            ? reason.message
            : uiText("文档 renderer 无效"),
      };
    }
  }, [
    artifact.contentType,
    artifact.payload,
    content,
    instanceId,
    isApp,
    nonce,
    renderer,
  ]);
  const srcDoc = renderedDocument.srcDoc;
  const renderError = renderedDocument.error;
  const instanceError =
    error ??
    renderError ??
    (pipeline.failure === "fail" ? pipeline.error : undefined);

  const [refreshFailure, setRefreshFailure] = useState<string | null>(null);
  const refreshPending = useRef(false);
  const refreshPanel = useCallback(async (): Promise<void> => {
    if (refreshPending.current) return;
    refreshPending.current = true;
    setRefreshFailure(null);
    try {
      await onRefresh();
      setChildReady(false);
      setLifecycle((current) => ({
        epoch: current.epoch + 1,
        nonce: randomNonce(),
      }));
    } catch (reason: unknown) {
      setRefreshFailure(
        reason instanceof Error ? reason.message : String(reason),
      );
    } finally {
      refreshPending.current = false;
    }
  }, [onRefresh]);

  const sendAppUpdate = useCallback((): void => {
    const iframe = iframeRef.current;
    if (!isApp || iframe?.contentWindow == null) return;
    iframe.contentWindow.postMessage(
      {
        namespace: extensionBridgeNamespace,
        type: "render.update",
        instanceId,
        nonce,
        payload: {
          content,
          contentType: artifact.contentType,
          worldId,
          channel: artifact.channel,
          key: artifact.key,
          interactionDisabled,
        },
      },
      "*",
    );
  }, [
    artifact.channel,
    artifact.contentType,
    artifact.key,
    content,
    instanceId,
    isApp,
    nonce,
    worldId,
    interactionDisabled,
  ]);

  useEffect(() => {
    function onMessage(event: MessageEvent): void {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (
        isExtensionBridgeReadyMessage(event.data, {
          instanceId,
          nonce,
        })
      ) {
        setChildReady(true);
        onBridgeEvent("bridge.ready");
        return;
      }
      if (
        isExtensionBridgeEventMessage(event.data, {
          instanceId,
          nonce,
        })
      ) {
        const payload = isRecord(event.data.payload) ? event.data.payload : {};
        onBridgeEvent("diagnostic");
        onError(
          typeof payload.message === "string"
            ? payload.message
            : uiText("扩展报告了未知诊断"),
        );
        return;
      }
      if (
        !isExtensionBridgeMessage(event.data, {
          instanceId,
          nonce,
        })
      )
        return;
      onBridgeEvent(event.data.command);
      const payload = isRecord(event.data.payload) ? event.data.payload : {};
      if (event.data.command === "read_channel") {
        respond(event, event.data, {
          artifacts: channelArtifacts.map((item) => ({
            recordId: item.recordId,
            channel: item.channel,
            ...(item.key === undefined ? {} : { key: item.key }),
            contentType: item.contentType,
            payload: item.payload,
            projection: item.projection,
            save: item.save,
            sequence: item.sequence,
            head: item.head,
          })),
        });
      } else if (event.data.command === "read_player_view") {
        const viewId = typeof payload.viewId === "string" ? payload.viewId : "";
        respond(event, event.data, {
          view: playerViews.find(
            (view) => isRecord(view) && view.id === viewId,
          ),
        });
      } else if (event.data.command === "read_story") {
        respond(event, event.data, { messages: readStory?.() ?? [] });
      } else if (event.data.command === "composer.set_draft") {
        if (interactionDisabled) {
          respondError(
            event,
            event.data,
            uiText("当前调用链正在提交，暂不能修改草稿"),
          );
        } else if (typeof payload.text !== "string") {
          respondError(
            event,
            event.data,
            uiText("composer.set_draft.text 必须是字符串"),
          );
        } else {
          const action =
            payload.action === undefined
              ? undefined
              : readPlayerAction(payload.action);
          if (action === null) {
            respondError(event, event.data, uiText("无效的草稿行动身份"));
          } else {
            if (action === undefined) onSetComposerDraft(payload.text);
            else onSetComposerDraft(payload.text, action);
            respondSuccess(event, event.data, { accepted: true });
          }
        }
      } else if (event.data.command === "panel.close") {
        onDisable();
        respond(event, event.data, { accepted: true });
      } else if (event.data.command === "panel.refresh") {
        void refreshPanel();
        respond(event, event.data, { accepted: true });
      } else if (event.data.command === "diagnostic") {
        onError(
          typeof payload.message === "string"
            ? payload.message
            : uiText("扩展报告了未知诊断"),
        );
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    channelArtifacts,
    instanceId,
    nonce,
    onBridgeEvent,
    onDisable,
    onError,
    onRefresh,
    onSetComposerDraft,
    readStory,
    interactionDisabled,
    playerViews,
    refreshPanel,
  ]);

  useEffect(() => {
    if (!childReady) return;
    sendAppUpdate();
  }, [childReady, sendAppUpdate]);

  function handleFrameLoad(): void {
    // The ready event is authoritative; load is a safe fallback for a local
    // document that does not install the bridge bootstrap.
    setChildReady(true);
    if (isApp) window.setTimeout(sendAppUpdate, 0);
  }

  const fallbackReason =
    instanceError ?? pipeline.error ?? artifact.frontend.diagnostic;
  const showFallback =
    disabled ||
    instanceError !== undefined ||
    artifact.frontend.fallback === "raw" ||
    pipeline.fallback;
  const itemStatus = disabled
    ? uiText("已停用")
    : showFallback
      ? uiText("纯文本显示")
      : undefined;
  const body = (
    <div
      id={bodyId}
      className="artifact-extension-item-content"
      hidden={fold?.open === false}
    >
      {refreshFailure !== null && (
        <div role="alert">
          {refreshFailure}{" "}
          <button type="button" onClick={() => void refreshPanel()}>
            {uiText("重试")}
          </button>
        </div>
      )}
      {needsPlayerViewAuthorization(artifact) ? (
        <>
          <p className="artifact-extension-untrusted-notice" role="status">
            {uiText("自定义玩家界面需要脚本授权，当前显示普通视图。")}{" "}
            {onOpenScriptPermissions === undefined ? null : (
              <button
                type="button"
                className="secondary-button"
                onClick={(event) =>
                  onOpenScriptPermissions(event.currentTarget)
                }
              >
                {uiText("内容包脚本权限")}
              </button>
            )}
          </p>
          <BuiltinPlayerViewPanel content={JSON.stringify(artifact.payload)} />
        </>
      ) : showFallback ? (
        <div className="artifact-extension-fallback" role="status">
          {(artifact.frontend.fallback === "raw" ||
            fallbackReason === undefined) && (
            <p>{uiText("扩展卡片暂时无法渲染，已切换为纯文本显示。")}</p>
          )}
          {fallbackReason !== undefined && <p>{fallbackReason}</p>}
          <pre>{pipeline.original}</pre>
          <button type="button" onClick={disabled ? onEnable : onDisable}>
            {disabled ? uiText("恢复此扩展") : uiText("停用此扩展")}
          </button>
        </div>
      ) : artifact.frontend.source === "player_view" &&
        renderer === undefined ? (
        <BuiltinPlayerViewPanel content={content} />
      ) : (
        <>
          {artifact.frontend.trustedLocalCode ? (
            <small className="artifact-extension-trusted-label">
              {uiText("本地可信代码")}
            </small>
          ) : null}
          <iframe
            ref={iframeRef}
            title={artifact.output}
            className="artifact-extension-frame"
            key={lifecycle.epoch}
            sandbox={artifact.frontend.trustedLocalCode ? "allow-scripts" : ""}
            srcDoc={srcDoc}
            onLoad={handleFrameLoad}
            onError={() => onError(uiText("扩展 iframe 加载失败"))}
          />
        </>
      )}
      {artifact.frontend.mount === "debug" ? (
        <details className="artifact-extension-debug">
          <summary>{uiText("产物诊断")}</summary>
          <dl>
            <dt>{uiText("来源")}</dt>
            <dd>
              {artifact.operationId} / {artifact.requestId} / attempt{" "}
              {artifact.requestAttempt}
            </dd>
            <dt>{uiText("保存／投影")}</dt>
            <dd>
              {artifact.save} / {artifact.projection}
            </dd>
            <dt>renderer revision</dt>
            <dd>{artifact.frontend.renderer?.revision ?? "built-in"}</dd>
          </dl>
          <p>raw payload</p>
          <pre>{pipeline.original}</pre>
          <p>regex steps</p>
          <pre>{JSON.stringify(pipeline.steps, null, 2)}</pre>
          {events.length === 0 ? null : (
            <p>bridge events: {events.join(", ")}</p>
          )}
        </details>
      ) : null}
      {events.length === 0 ? null : (
        <details className="artifact-extension-events">
          <summary>
            {uiText("bridge 事件（")}
            {events.length}）
          </summary>
          <ul>
            {events.map((event, index) => (
              <li key={`${event}-${index}`}>{event}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
  return (
    <article
      className={`artifact-extension-instance${instanceError ? " has-error" : ""}`}
      data-artifact-output={artifact.output}
      data-artifact-status={artifact.frontend.status}
      data-extension-authority={
        artifact.frontend.authority ?? "non_authoritative_artifact"
      }
    >
      {fold === undefined ? null : (
        <button
          type="button"
          className="artifact-extension-item-toggle"
          aria-expanded={fold.open}
          aria-controls={bodyId}
          onClick={fold.onToggle}
        >
          <span aria-hidden="true">{fold.open ? "▾" : "▸"}</span>
          <span>{fold.name}</span>
          {!fold.open && itemStatus !== undefined ? (
            <small className="artifact-extension-item-status">
              {itemStatus}
            </small>
          ) : null}
        </button>
      )}
      {body}
    </article>
  );
}

function respond(
  event: MessageEvent,
  request: ExtensionBridgeMessage,
  payload: unknown,
): void {
  respondSuccess(event, request, payload);
}

function respondSuccess(
  event: MessageEvent,
  request: ExtensionBridgeMessage,
  payload: unknown,
): void {
  respondEnvelope(event, request, { ok: true, payload });
}

function respondError(
  event: MessageEvent,
  request: ExtensionBridgeMessage,
  error: string,
): void {
  respondEnvelope(event, request, { ok: false, error });
}

function respondEnvelope(
  event: MessageEvent,
  request: ExtensionBridgeMessage,
  result: { ok: true; payload: unknown } | { ok: false; error: string },
): void {
  if (request.requestId === undefined) return;
  const source = event.source;
  if (source !== null && "postMessage" in source)
    (source as WindowProxy).postMessage(
      {
        namespace: extensionBridgeNamespace,
        type: "bridge.response",
        ok: result.ok,
        requestId: request.requestId,
        instanceId: request.instanceId,
        nonce: request.nonce,
        ...(result.ok ? { payload: result.payload } : { error: result.error }),
      },
      "*",
    );
}

function replacementText(
  replacement: string,
  args: unknown[],
  source: string,
): string {
  const match = typeof args[0] === "string" ? args[0] : "";
  const offset = typeof args.at(-2) === "number" ? (args.at(-2) as number) : 0;
  const captureEnd = typeof args.at(-1) === "object" ? -3 : -2;
  const captures = args.slice(1, captureEnd);
  return replacement.replace(
    /\$(\$|&|`|'|\d{1,2})/gu,
    (_token, code: string) => {
      if (code === "&") return match;
      if (code === "`") return source.slice(0, offset);
      if (code === "'") return source.slice(offset + match.length);
      if (/^\d{1,2}$/u.test(code)) {
        const capture = captures[Number(code) - 1];
        return typeof capture === "string" ? capture : "";
      }
      return "$";
    },
  );
}

function inlineMarkdown(value: string): string {
  return value
    .replace(/`([^`]+)`/gu, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/gu, "<strong>$1</strong>");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

function hashForDom(value: string): string {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function randomNonce(): string {
  return createClientId("extension-nonce");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

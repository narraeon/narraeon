import { stringify } from "yaml";
import { defaultFollowupItems } from "./ordered-followups.ts";
import type { AppLocale } from "../protocol/appPreferences.ts";
import {
  applicationPresetFilesForLocale,
  orchestrationFormat,
  orchestrationManifest,
  defaultPresetMembersYaml,
} from "./application-preset-files.ts";

/**
 * An ordinary, portable play-preset asset. Runtime treats this exactly like
 * any author-supplied file map. The export is only a convenient workbench
 * starting point and may be copied, edited, exported, or deleted.
 */
export function firstPartyActionChoicesPresetFilesForLocale(
  locale: AppLocale,
): Record<string, string> {
  const displayName = locale === "zh-CN" ? "下一步建议" : "Next-step ideas";
  return {
    ...applicationPresetFilesForLocale(locale),
    [orchestrationManifest]: `format: ${orchestrationFormat}
name: action-choices-recommended
callChain: call-chain.yaml
${defaultPresetMembersYaml()}mergeConsecutiveMessages: false
mounts:
  player.options: composer_above
extensions:
  - renderers/player-options.html
  - scripts/player-options.js
  - assets/player-options.css
`,
    "call-chain.yaml": `format: narraeon.play-call-chain/v2
narrative: []
${stringify({ followupItems: defaultFollowupItems([{ id: "player_options" }]) })}followups:
  - id: player_options
    displayName: ${displayName}
    prompt:
      role: author_instruction
      markdown: prompts/options.md
    maxArtifactBytes: 32768
    artifacts:
      - name: player_options
        channel: player.options
        strategy: replace
        contentType: application/json
        renderer: renderers/player-options.html
        rendererRevision: v2
        rendererMode: app
        scripts:
          - scripts/player-options.js
        assets:
          - assets/player-options.css
        save: commit
        invalidation: new_operation
        required: true
        maxEmits: 1
        payloadContract:
          type: array
          minItems: 4
          maxItems: 4
          uniqueBy: id
          items:
            type: object
            additionalProperties: false
            required:
              - id
              - label
              - prompt
            properties:
              id:
                type: string
                minLength: 1
                maxLength: 64
              label:
                type: string
                minLength: 1
                maxLength: 80
              description:
                type: string
                maxLength: 240
              prompt:
                type: string
                minLength: 1
                maxLength: 1000
`,

    "prompts/options.md":
      locale === "zh-CN"
        ? `# 提交后下一步建议

根据玩家刚刚看到的局面和当前参与方式，给出四种短而具体、彼此有实质差异的下一步建议。差异应体现在目标、方法、风险或态度上，而不是只替换近义词。

建议只使用当前参与身份与信息范围允许的信息，给出符合当前局面和参与方式的下一步；可以是行动、观察、推演或事件指令，不替角色利用其并不知道的信息。每项建议只是可以填入输入框的草稿：表达玩家准备做什么，不宣称行动已经发生，不预先写定结果，也不替玩家选择或发送。字段、数量和提交方式服从当前后置请求的 Runtime 产物说明。
`
        : `# Next-step ideas after the commit

For the situation and form of participation the player has just seen, provide four short, concrete next-step ideas that differ meaningfully from one another. Vary the goal, method, risk, or attitude rather than swapping synonyms.

Use information allowed by the current participation and viewpoint. Offer next steps appropriate to the situation and participation, such as action, observation, simulation or event direction; do not give characters knowledge they do not have. Each idea is a draft that may be placed in the input box: it expresses what the player is preparing to do, never claims the action has happened, predetermines an outcome, chooses for the player, or sends the input. Follow the current follow-up request's Runtime artifact contract for fields, count, and submission.
`,
    "renderers/player-options.html": `<!doctype html>
<html><head><meta charset="utf-8"><title>${displayName}</title></head><body>
<main id="player-options-root" aria-label="${displayName}"></main>
</body></html>
`,
    "scripts/player-options.js": `(function () {
  var root = document.getElementById("player-options-root");
  var pending = new Map();

  function post(command, payload) {
    var requestId = "draft-" + Math.random().toString(36).slice(2);
    parent.postMessage({
      namespace: "narraeon.extension.v1",
      command: command,
      instanceId: document.documentElement.dataset.narraeonInstance,
      nonce: document.documentElement.dataset.narraeonNonce,
      requestId: requestId,
      payload: payload
    }, "*");
    pending.set(requestId, true);
  }
  function draw(raw, disabled) {
    root.replaceChildren();
    var options;
    try { options = JSON.parse(raw); } catch (_) { return; }
    if (!Array.isArray(options)) return;
    options.forEach(function (option) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "player-option";
      button.dataset.optionId = option.id;
      button.disabled = Boolean(disabled);
      var label = document.createElement("strong");
      label.textContent = option.label;
      button.append(label);
      if (option.description) {
        var detail = document.createElement("small");
        detail.textContent = option.description;
        button.append(detail);
      }
      button.addEventListener("click", function () {
        post("composer.set_draft", { text: option.prompt });
      });
      root.append(button);
    });
  }
  window.addEventListener("message", function (event) {
    if (!event.data || event.data.namespace !== "narraeon.extension.v1") return;
    if (event.data.type === "render.update") {
      draw(event.data.payload && event.data.payload.content, event.data.payload && event.data.payload.interactionDisabled);
      return;
    }
    if (event.data.type === "bridge.response") pending.delete(event.data.requestId);
  });
}());
`,
    "assets/player-options.css": `body { margin: 0; padding: .2rem; font: 14px/1.4 system-ui, sans-serif; color: #202020; overscroll-behavior: contain; }
#player-options-root { display: grid; gap: .4rem; }
@media (min-width: 30rem) {
  #player-options-root { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.player-option { display: grid; align-content: start; gap: .15rem; min-height: 44px; padding: .4rem .6rem; border: 1px solid #c9c0b1; border-radius: .5rem; background: #fffaf1; color: inherit; font: inherit; text-align: start; overflow-wrap: anywhere; cursor: pointer; }
.player-option:not(:disabled):hover, .player-option:focus-visible { border-color: #a66a42; }
.player-option:focus-visible { outline: 2px solid #a66a42; outline-offset: 1px; }
.player-option:disabled { cursor: default; opacity: .6; }
.player-option small { color: #6c6259; }
`,
  };
}

export const firstPartyActionChoicesPresetFiles =
  firstPartyActionChoicesPresetFilesForLocale("en");

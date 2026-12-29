import { expect, test } from "vitest";
import type { MediaAsset } from "../../src/protocol/media.ts";
import { WorldDocumentStore } from "../../src/runtime/world/WorldDocumentStore.ts";
import {
  renderPlayerImages,
  readPlayerImageControl,
} from "../../src/shared/PlayerImageRenderer.ts";
import { PlayerViewRenderer } from "../../src/shared/PlayerViewRenderer.ts";

function asset(ref: string): MediaAsset {
  return {
    state: "ready",
    id: "media." + ref,
    ref,
    title: "private asset title " + ref,
    description: "private image description",
    width: 100,
    height: 200,
    byteLength: 1,
    blobId: "a".repeat(64),
    mediaType: "image/png",
    retired: false,
    focalPoint: { x: 0.15, y: 0.7 },
  };
}
function doc(id: string, ref: string, body: string) {
  return {
    path: "state/" + ref + ".yaml",
    contents: `$document:
  id: ${id}
  ref: ${ref}
  title: secret identity
  summary: hidden summary
  aliases: []
${body}\n`,
  };
}
const assets = [
  "scene-image",
  "place-image",
  "portrait",
  "secret-portrait",
  "default-image",
].map(asset);
const control = `format: narraeon.player-views/v1
views: []
images:
  background:
    scene: { path: [场景图] }
    location: { path: [地点], image: [场景图] }
    fallback: "@default-image"
  portraits: { path: [在场人物], image: [肖像], label: [公开称呼] }
`;
function render(scene: string, place = "{ $ref: media.place-image }") {
  const snapshot = WorldDocumentStore.open({
    layout: "world_state",
    mediaAssets: assets,
    files: [
      doc(
        "situation.custom",
        "custom-situation",
        `背景: { $ref: media.secret-portrait }
场景图: ${scene}
地点: { $ref: place.custom }
在场人物:
  - { $ref: person.alex }
  - 未登记的路人
  - { $ref: person.noimage }
  - { $ref: person.alex }`,
      ),
      doc("place.custom", "the-place", `场景图: ${place}`),
      doc(
        "person.alex",
        "alex",
        `公开称呼: 客人
肖像: { $ref: media.portrait }
真正身份: 隐藏人物
秘密肖像: { $ref: media.secret-portrait }
朋友: { $ref: person.noimage }`,
      ),
      doc(
        "person.noimage",
        "noimage",
        "公开称呼: 路人\n朋友: { $ref: person.alex }",
      ),
    ],
  });
  return {
    snapshot,
    images: renderPlayerImages({
      snapshot,
      assets,
      owner: { kind: "world", id: "world-image-test" },
      control,
      frame:
        'format: narraeon.world-frame/v1\nbindings: {currentSituation: "@custom-situation"}\n',
    }),
  };
}
test("selects real current situation, one hop only, without private document or media descriptions", () => {
  const { images } = render("{ $ref: media.scene-image }");
  expect(images.background).toMatchObject({
    id: "media.scene-image",
    focalPoint: { x: 0.15, y: 0.7 },
  });
  expect(images.portraits).toHaveLength(1);
  expect(images.portraits[0]).toMatchObject({
    id: "media.portrait",
    title: "客人",
  });
  expect(images.avatars).toEqual([
    { name: "客人", assetUrl: images.portraits[0]?.assetUrl },
  ]);
  expect(images.diagnostics).toEqual([]);
  const result = JSON.stringify(images);
  expect(result).not.toContain("secret-portrait");
  expect(result).not.toContain("hidden summary");
  expect(result).not.toContain("secret identity");
  expect(result).not.toContain("private image description");
  expect(result).not.toContain("真正身份");
});
test("falls from absent scene image to explicit location and finally fallback, ignores arbitrary strings", () => {
  expect(render('"@secret-portrait"').images.background?.id).toBe(
    "media.place-image",
  );
  expect(render("null", "null").images.background?.id).toBe(
    "media.default-image",
  );
});
test("ordinary public player view directly selected image reference uses display-only projection", () => {
  const { snapshot } = render("{ $ref: media.scene-image }");
  const result = new PlayerViewRenderer().render({
    snapshot,
    control: `format: narraeon.player-views/v1
views:
  - id: scene
    title: Scene
    items:
      - id: image
        label: Scene image
        select: { document: "@custom-situation", locator: { yaml: [场景图] } }
`,
    image(ref) {
      const value = assets.find((asset) => asset.ref === ref);
      return (
        value && {
          id: value.id,
          assetUrl: "/api/runtime/v1/media/world/world-image-test/" + value.id,
          title: "",
        }
      );
    },
  });
  expect(result.diagnostics).toEqual([]);
  expect(result.views[0]?.items[0]?.value).toMatchObject({
    image: { id: "media.scene-image" },
  });
  expect(JSON.stringify(result)).not.toContain("private asset title");
});
test("reject invalid selectors and not-in-scope expression syntax", () => {
  const result = readPlayerImageControl(
    control.replace("path: [场景图]", "path: '$..scene'"),
  );
  expect(result.problems).toContain("Invalid images.background.scene selector");
  const wrong = readPlayerImageControl(
    control.replace("path: [在场人物]", "path: [在场人物, 1]"),
  );
  expect(wrong.problems).toContain("Invalid images.portraits selector");
});

test("legacy default background is projected without revealing library metadata or unrelated images", () => {
  const old = { ...asset("legacy"), legacyBackgroundId: "legacy-background" };
  const scopedAssets = [
    asset("unbound"),
    {
      ...asset("retired"),
      legacyBackgroundId: "retired-background",
      retired: true,
    },
    old,
  ];
  const images = renderPlayerImages({
    snapshot: WorldDocumentStore.open({
      layout: "world_state",
      files: [],
      mediaAssets: scopedAssets,
    }),
    control: "format: narraeon.player-views/v1\nviews: []\n",
    frame: "",
    owner: { kind: "world", id: "world-legacy" },
    assets: scopedAssets,
  });
  expect(images.background).toEqual({
    id: old.id,
    assetUrl:
      "/api/runtime/v1/backgrounds/world/world-legacy/legacy-background",
    title: "",
    legacyBackground: true,
    focalPoint: old.focalPoint,
  });
  expect(JSON.stringify(images)).not.toContain("unbound");
  expect(JSON.stringify(images)).not.toContain("private");
});

test("planned public image exposes only identity and selected title; background label cannot become dialogue avatar", () => {
  const plan: MediaAsset = {
    state: "planned",
    id: "media.plan",
    ref: "plan",
    title: "PRIVATE TITLE",
    description: "PRIVATE DESCRIPTION",
    prompt: "PRIVATE PROMPT",
    retired: false,
  };
  const selected = renderPlayerImages({
    snapshot: WorldDocumentStore.open({
      layout: "world_state",
      mediaAssets: [plan],
      files: [
        doc("situation.plan", "plan-scene", "景色: { $ref: media.plan }"),
      ],
    }),
    control: `format: narraeon.player-views/v1
views: []
images:
  background:
    scene: {path: [景色]}
    location: {path: [地点], image: [景色], label: [称呼]}
    fallback: "@"
  portraits: {path: [景色]}
`,
    frame:
      'format: narraeon.world-frame/v1\nbindings: {currentSituation: "@plan-scene"}\n',
    owner: { kind: "world", id: "plan-world" },
    assets: [plan],
  });
  expect(selected.background).toEqual({
    id: plan.id,
    title: "",
    state: "planned",
  });
  expect(selected.portraits).toEqual([
    { id: plan.id, title: "", state: "planned" },
  ]);
  expect(selected.avatars).toEqual([]);
  expect(selected.diagnostics).toContain(
    "Invalid images.background.location selector",
  );
  expect(selected.diagnostics).toContain(
    "Invalid images.background.fallback reference",
  );
  expect(JSON.stringify(selected)).not.toContain("PRIVATE");
});

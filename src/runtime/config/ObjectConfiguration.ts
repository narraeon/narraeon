import type { AppLocale } from "../../protocol/appPreferences.ts";
import type { Gameplay } from "../../protocol/gameplay.ts";
import type {
  ObjectPreferenceChange,
  ObjectPreferences,
  ObjectPreferencesView,
  ObjectTarget,
} from "../../protocol/objectPreferences.ts";
import { promptArrangementKey } from "../../shared/prompt-arrangement.ts";
import type { ContentWorkspace } from "../content/ContentWorkspace.ts";
import { type ModelConnectionStore } from "../model/ModelConnectionStore.ts";
import {
  FileNativePlayPresetError,
  type FileNativePlayPresetStore,
  type PlayPresetBinding,
} from "../play/FileNativePlayPresetStore.ts";
import {
  effectiveAuthorPromptEntries,
  effectivePlayPromptEntries,
} from "../prompt/FileNativePromptCompiler.ts";
import { RuntimeRequestRejection } from "../RuntimeRequestRejection.ts";
import type { FileNativeWorldStore } from "../world/FileNativeWorldStore.ts";

export class ObjectConfiguration {
  readonly #content: ContentWorkspace;
  readonly #worlds: FileNativeWorldStore;
  readonly #presets: FileNativePlayPresetStore;
  readonly #models: ModelConnectionStore;
  readonly #locale: () => AppLocale;

  constructor(
    content: ContentWorkspace,
    worlds: FileNativeWorldStore,
    presets: FileNativePlayPresetStore,
    models: ModelConnectionStore,
    locale: () => AppLocale,
  ) {
    this.#content = content;
    this.#worlds = worlds;
    this.#presets = presets;
    this.#models = models;
    this.#locale = locale;
  }

  preferences({ kind, id }: ObjectTarget): Promise<ObjectPreferences> {
    return (kind === "package" ? this.#content : this.#worlds).readPreferences(
      id,
    );
  }

  async bindPreset(
    preferences: ObjectPreferences,
    override?: { id: string; revision?: string | undefined },
  ): Promise<PlayPresetBinding> {
    const presetId = override?.id ?? preferences.presetId;
    const binding = await (
      override === undefined
        ? this.#presets.bindApplied(presetId)
        : this.#presets.bindRevision(override.id, override.revision)
    ).catch((error: unknown) => {
      if (
        override === undefined &&
        presetId !== undefined &&
        error instanceof FileNativePlayPresetError &&
        error.code === "not_found"
      )
        throw new FileNativePlayPresetError(
          "not_found",
          `The specified orchestration (${presetId}) is missing. Choose an existing orchestration or follow the workspace default.`,
        );
      throw error;
    });
    return {
      ...binding,
      ...switchesFor(preferences, binding.id),
    };
  }

  async preset(target: ObjectTarget) {
    return this.bindPreset(await this.preferences(target));
  }

  async view(target: ObjectTarget): Promise<ObjectPreferencesView> {
    const [preferences, presets, models, gameplay] = await Promise.all([
      this.preferences(target),
      this.#presets.list(),
      this.#models.view(),
      target.kind === "world"
        ? this.#worlds.gameplay(target.id)
        : this.#content.readPreferencesGameplay(target.id),
    ]);
    const presetId = preferences.presetId ?? presets.currentPresetId;
    const connectionId = preferences.connectionId ?? models.activeConnectionId;
    const preset = presets.presets.find(({ id }) => id === presetId);
    const connection = models.connections.find(({ id }) => id === connectionId);
    const binding =
      preset?.enabled && preset.validation.status === "valid"
        ? await this.bindPreset(preferences, {
            id: preset.id,
            revision: preset.revision,
          }).catch(ignorePresetError)
        : undefined;
    return {
      preset: {
        source: preferences.presetId === undefined ? "workspace" : "local",
        id: presetId,
        name: preset?.name ?? null,
        revision: binding?.revision ?? null,
        ...(preset?.enabled === false ? { disabled: true } : {}),
      },
      connection: {
        source: preferences.connectionId === undefined ? "workspace" : "local",
        id: connectionId,
        name: connection?.name ?? null,
        available:
          connection !== undefined &&
          (preferences.connectionId === undefined
            ? models.configured
            : (await this.#models.bindActiveIfPresent(connection.id)) !== null),
      },
      prompts:
        binding === undefined
          ? { play: [], author: [] }
          : this.promptChoices(binding, target, gameplay),
    };
  }

  async change(
    target: ObjectTarget,
    change: ObjectPreferenceChange,
  ): Promise<ObjectPreferencesView> {
    const store = target.kind === "package" ? this.#content : this.#worlds;
    await store.updatePreferences(target.id, async (current) => {
      if (change.kind === "preset" || change.kind === "connection") {
        const next = { ...current };
        const key = change.kind === "preset" ? "presetId" : "connectionId";
        if (change.id === null) delete next[key];
        else {
          const available =
            change.kind === "preset"
              ? (await this.#presets.list()).presets.filter(
                  ({ enabled }) => enabled,
                )
              : (await this.#models.view()).connections;
          if (!available.some(({ id }) => id === change.id))
            throw new RuntimeRequestRejection(
              "The selected orchestration or model connection is unavailable",
            );
          next[key] = change.id;
        }
        return next;
      }
      const binding = await this.bindPreset(current);
      if (binding.id !== change.presetId)
        throw new RuntimeRequestRejection(
          "The effective orchestration changed. Load its prompts before editing.",
        );
      const gameplay =
        target.kind === "world"
          ? await this.#worlds.gameplay(target.id)
          : await this.#content.readPreferencesGameplay(target.id);
      const entries = this.entries(binding, target, gameplay)[change.surface];
      const selected = entries.find(
        ({ entry }) => promptArrangementKey(entry) === change.entry,
      );
      if (
        selected === undefined ||
        selected.entry.kind === "world" ||
        selected.builtin?.required
      )
        throw new RuntimeRequestRejection(
          "This prompt cannot be switched locally",
        );
      const group = selected.builtin?.group;
      const siblings = new Set(
        entries
          .filter(
            ({ builtin }) => group !== undefined && builtin?.group === group,
          )
          .map(({ entry }) => promptArrangementKey(entry)),
      );
      const switches = (binding.promptSwitches ?? []).filter(
        (item) =>
          item.surface !== change.surface ||
          (item.entry !== change.entry &&
            !(
              change.enabled === true &&
              item.enabled &&
              siblings.has(item.entry)
            )),
      );
      if (change.enabled !== null)
        switches.push({
          surface: change.surface,
          entry: change.entry,
          enabled: change.enabled,
        });
      const prompts = (current.prompts ?? []).filter(
        ({ presetId }) => presetId !== binding.id,
      );
      if (switches.length > 0) prompts.push({ presetId: binding.id, switches });
      return { ...current, prompts };
    });
    return this.view(target);
  }

  private entries(
    binding: PlayPresetBinding,
    target: ObjectTarget,
    gameplay: Gameplay,
  ) {
    const locale = this.#locale();
    return {
      play:
        binding.definition.playPrompts === undefined
          ? []
          : effectivePlayPromptEntries(binding, locale, gameplay),
      author: effectiveAuthorPromptEntries(
        binding,
        locale,
        gameplay,
        target.kind === "package" ? "setting" : "world-revision",
      ),
    };
  }

  private promptChoices(
    binding: PlayPresetBinding,
    target: ObjectTarget,
    gameplay: Gameplay,
  ): ObjectPreferencesView["prompts"] {
    const entries = this.entries(binding, target, gameplay);
    const choices = (surface: "play" | "author") =>
      entries[surface].map(({ entry, builtin, applies }) => {
        const key = promptArrangementKey(entry);
        return {
          entry: key,
          name:
            entry.kind === "world"
              ? this.#locale() === "zh-CN"
                ? "完整世界提示"
                : "Full world prompt"
              : entry.kind === "builtin"
                ? (builtin?.name ?? entry.builtin)
                : entry.name,
          enabled: applies && (entry.kind === "world" || entry.enabled),
          applies,
          required: entry.kind === "world" || builtin?.required === true,
          local:
            binding.promptSwitches?.find(
              (item) => item.entry === key && item.surface === surface,
            )?.enabled ?? null,
        };
      });
    return { play: choices("play"), author: choices("author") };
  }
}

function switchesFor(preferences: ObjectPreferences, id: string) {
  const switches = preferences.prompts?.find(
    ({ presetId }) => presetId === id,
  )?.switches;
  return switches === undefined ? {} : { promptSwitches: switches };
}

function ignorePresetError(error: unknown): undefined {
  if (!(error instanceof FileNativePlayPresetError)) throw error;
}

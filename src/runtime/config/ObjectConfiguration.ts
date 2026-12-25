import {
  builtinOrchestrationId,
  builtinOrchestrationKeyForId,
  defaultOrchestrationKey,
  isBuiltinOrchestrationKey,
} from "../../shared/builtin-orchestration-templates.ts";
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

  private rawPreferences({
    kind,
    id,
  }: ObjectTarget): Promise<ObjectPreferences> {
    return (kind === "package" ? this.#content : this.#worlds).readPreferences(
      id,
    );
  }

  private async targetMetadata(
    target: ObjectTarget,
  ): Promise<{ gameplay: Gameplay; recommended?: string }> {
    if (target.kind === "world")
      return { gameplay: await this.#worlds.gameplay(target.id) };
    return this.#content.readPreferencesOrchestration(target.id);
  }

  private async choose(
    target: ObjectTarget,
    preferences: ObjectPreferences,
    metadata?: { gameplay: Gameplay; recommended?: string },
  ) {
    const { gameplay, recommended } =
      metadata ?? (await this.targetMetadata(target));
    const fallback = builtinOrchestrationId(defaultOrchestrationKey(gameplay));
    if (preferences.presetId !== undefined) {
      const key = builtinOrchestrationKeyForId(preferences.presetId);
      if (key !== undefined && !isBuiltinOrchestrationKey(key))
        return {
          source: "fallback" as const,
          id: fallback,
          unknownTemplateKey: key,
          bindingId: preferences.presetId,
        };
      return {
        source: "local" as const,
        id: preferences.presetId,
        bindingId: preferences.presetId,
      };
    }
    if (target.kind === "world") {
      const { currentPresetId } = await this.#presets.list();
      return {
        source: "workspace" as const,
        id: currentPresetId,
        bindingId: currentPresetId,
      };
    }
    if (recommended !== undefined) {
      const bindingId = builtinOrchestrationId(recommended);
      if (isBuiltinOrchestrationKey(recommended))
        return { source: "recommendation" as const, id: bindingId, bindingId };
      return {
        source: "fallback" as const,
        id: fallback,
        unknownTemplateKey: recommended,
        bindingId,
      };
    }
    return { source: "fallback" as const, id: fallback, bindingId: fallback };
  }

  async preferences(target: ObjectTarget): Promise<ObjectPreferences> {
    const raw = await this.rawPreferences(target);
    const choice = await this.choose(target, raw);
    return { ...raw, presetId: choice.id };
  }

  /** Bind only at creation or normal world entry/send; reads and previews do not write. */
  async worldPreferences(id: string): Promise<ObjectPreferences> {
    const target = { kind: "world" as const, id };
    const raw = await this.rawPreferences(target);
    if (raw.presetId === undefined) {
      const choice = await this.choose(target, raw);
      await this.#worlds.updatePreferences(id, (current) =>
        Promise.resolve(
          current.presetId === undefined
            ? { ...current, presetId: choice.bindingId }
            : current,
        ),
      );
    }
    return this.preferences(target);
  }

  async newWorldPreferences(
    packageId: string,
    metadata: { gameplay: Gameplay; recommended?: string },
  ): Promise<{ preferences: ObjectPreferences; effective: ObjectPreferences }> {
    const target = { kind: "package" as const, id: packageId };
    const raw = await this.rawPreferences(target);
    const choice = await this.choose(target, raw, metadata);
    // Copy only switches belonging to the actual starting solution.
    const prompts = raw.prompts?.filter(
      ({ presetId }) => presetId === choice.id,
    );
    const preferences = {
      ...raw,
      presetId: choice.bindingId,
      ...(prompts === undefined ? {} : { prompts }),
    };
    return { preferences, effective: { ...preferences, presetId: choice.id } };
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
          `The specified orchestration (${presetId}) is missing. Choose an existing orchestration in object settings.`,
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
    const [preferences, presets, models, metadata] = await Promise.all([
      this.rawPreferences(target),
      this.#presets.list(),
      this.#models.view(),
      this.targetMetadata(target),
    ]);
    const choice = await this.choose(target, preferences, metadata);
    const presetId = choice.id;
    const { gameplay } = metadata;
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
        source: choice.source,
        ...("unknownTemplateKey" in choice
          ? { unknownTemplateKey: choice.unknownTemplateKey }
          : {}),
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
    const metadata = await this.targetMetadata(target);
    await store.updatePreferences(target.id, async (current) => {
      if (change.kind === "preset" || change.kind === "connection") {
        const next = { ...current };
        const key = change.kind === "preset" ? "presetId" : "connectionId";
        if (change.id === null) {
          if (change.kind === "preset" && target.kind === "world")
            next.presetId = builtinOrchestrationId(
              defaultOrchestrationKey(metadata.gameplay),
            );
          else delete next[key];
        } else {
          const available =
            change.kind === "preset"
              ? (await this.#presets.list()).presets.filter(
                  ({ enabled, validation }) =>
                    enabled && validation.status === "valid",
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
      const choice = await this.choose(target, current, metadata);
      const binding = await this.bindPreset({
        ...current,
        presetId: choice.id,
      });
      if (binding.id !== change.presetId)
        throw new RuntimeRequestRejection(
          "The effective orchestration changed. Load its prompts before editing.",
        );
      const { gameplay } = metadata;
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

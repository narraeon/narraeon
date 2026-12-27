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
  PromptSwitch,
} from "../../protocol/objectPreferences.ts";
import {
  builtinPlayPrompts,
  defaultPlayBehavior,
  orderedPromptGroup,
  type OrderedPlayPrompt,
} from "../../shared/ordered-play-prompts.ts";
import { builtinAuthorPrompts } from "../../shared/ordered-author-prompts.ts";
import { promptArrangementKey } from "../../shared/prompt-arrangement.ts";
import type { ContentWorkspace } from "../content/ContentWorkspace.ts";
import { type ModelConnectionStore } from "../model/ModelConnectionStore.ts";
import {
  FileNativePlayPresetError,
  type FileNativePlayPresetStore,
  type PlayPresetBinding,
  type PlayPresetDefinition,
} from "../play/FileNativePlayPresetStore.ts";
import {
  effectiveAuthorPromptEntries,
  effectivePlayPromptEntries,
  effectivePlayBehavior,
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

  private rawPreferences(
    { kind, id }: ObjectTarget,
    scanning = false,
  ): Promise<ObjectPreferences> {
    const store = kind === "package" ? this.#content : this.#worlds;
    return scanning ? store.readPreferenceFile(id) : store.readPreferences(id);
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
    const key = builtinOrchestrationKeyForId(preferences.presetId);
    if (
      preferences.presetId !== undefined &&
      (key === undefined || isBuiltinOrchestrationKey(key))
    )
      return {
        source: "local" as const,
        id: preferences.presetId,
        bindingId: preferences.presetId,
      };
    const { gameplay, recommended } =
      metadata ?? (await this.targetMetadata(target));
    const fallback = builtinOrchestrationId(defaultOrchestrationKey(gameplay));
    if (preferences.presetId !== undefined && key !== undefined)
      return {
        source: "fallback" as const,
        id: fallback,
        unknownTemplateKey: key,
        bindingId: preferences.presetId,
      };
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
    const switches = switchesFor(raw, choice.id).promptSwitches;
    const preferences = {
      ...(raw.connectionId === undefined
        ? {}
        : { connectionId: raw.connectionId }),
      presetId: choice.bindingId,
      ...(switches === undefined
        ? {}
        : { promptOverride: { presetId: choice.id, switches } }),
    };
    return { preferences, effective: { ...preferences, presetId: choice.id } };
  }

  async bindPreset(
    preferences: ObjectPreferences,
    override?: { id: string; revision?: string | undefined },
  ): Promise<PlayPresetBinding> {
    const presetId = override?.id ?? preferences.presetId;
    if (presetId === undefined)
      throw new RuntimeRequestRejection("Choose an orchestration");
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
      preset?.validation.status === "valid"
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
      playBehavior:
        binding === undefined
          ? { ...defaultPlayBehavior }
          : effectivePlayBehavior(this.entries(binding, target, gameplay).play),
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
    // Resolve scheme/model data before taking the object's metadata lock.
    // Publishing a shared scheme takes the preset lock and prunes object
    // preferences; taking those locks in reverse order would stall saves.
    if (
      (change.kind === "preset" || change.kind === "connection") &&
      change.id !== null
    ) {
      const available =
        change.kind === "preset"
          ? (await this.#presets.list()).presets.filter(
              ({ validation }) => validation.status === "valid",
            )
          : (await this.#models.view()).connections;
      if (!available.some(({ id }) => id === change.id))
        throw new RuntimeRequestRejection(
          "The selected orchestration or model connection is unavailable",
        );
    }
    const promptBinding =
      change.kind === "prompt" || change.kind === "prompt-group"
        ? await this.#presets.bindApplied(change.presetId)
        : undefined;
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
          next[key] = change.id;
        }
        if (change.kind === "preset") {
          const before = await this.choose(target, current, metadata);
          const after = await this.choose(target, next, metadata);
          if (before.bindingId !== after.bindingId) {
            delete next.prompts;
            delete next.promptOverride;
          }
        }
        return next;
      }
      const choice = await this.choose(target, current, metadata);
      if (choice.id !== change.presetId || promptBinding === undefined)
        throw new RuntimeRequestRejection(
          "The effective orchestration changed. Load its prompts before editing.",
        );
      const binding = {
        ...promptBinding,
        ...switchesFor(current, promptBinding.id),
      };
      const { gameplay } = metadata;
      const entries = this.entries(binding, target, gameplay)[change.surface];
      const selected =
        change.kind === "prompt"
          ? entries.find(
              ({ entry }) => promptArrangementKey(entry) === change.entry,
            )
          : undefined;
      const groupOf = ({ entry, builtin }: (typeof entries)[number]) =>
        orderedPromptGroup(entry, builtin === undefined ? [] : [builtin]);
      const group =
        change.kind === "prompt-group"
          ? change.group
          : selected === undefined
            ? undefined
            : groupOf(selected);
      const members = entries.filter(
        (member) => group !== undefined && groupOf(member) === group,
      );
      if (change.kind === "prompt-group") {
        if (
          members.length === 0 ||
          (typeof change.selection === "string" &&
            !members.some(
              ({ entry }) => promptArrangementKey(entry) === change.selection,
            ))
        )
          throw new RuntimeRequestRejection(
            "This group or member is not in the orchestration",
          );
      } else if (
        !selected ||
        selected.entry.kind === "world" ||
        selected.builtin?.required
      ) {
        throw new RuntimeRequestRejection(
          "This prompt cannot be switched locally",
        );
      }
      const sameGroup = new Set(
        members.map(({ entry }) => promptArrangementKey(entry)),
      );
      const resetGroup =
        change.kind === "prompt-group" ||
        (change.enabled === true && group !== undefined);
      const switches = (binding.promptSwitches ?? []).filter(
        (item) =>
          item.surface !== change.surface ||
          !(resetGroup
            ? sameGroup.has(item.entry)
            : change.kind === "prompt" && item.entry === change.entry),
      );
      const append = (entry: string, enabled: boolean) =>
        switches.push({ surface: change.surface, entry, enabled });
      if (change.kind === "prompt-group") {
        if (typeof change.selection === "string")
          append(change.selection, true);
        else if (change.selection === false)
          for (const { entry } of members)
            append(promptArrangementKey(entry), false);
      } else if (change.enabled !== null) append(change.entry, change.enabled);
      const next = { ...current };
      delete next.prompts;
      delete next.promptOverride;
      const normalized = normalizeMemberSwitches(switches, binding.definition);
      if (normalized.length > 0)
        next.promptOverride = { presetId: binding.id, switches: normalized };
      return next;
    });
    return this.view(target);
  }

  private async preferenceTargets(): Promise<ObjectTarget[]> {
    return [
      ...(await this.#worlds.listPreferenceWorldIds()).map((id) => ({
        kind: "world" as const,
        id,
      })),
      ...(await this.#content.listPreferencePackageIds()).map((id) => ({
        kind: "package" as const,
        id,
      })),
    ];
  }

  /** Preserve the actual locally enabled members of released custom schemes. */
  async usedPromptMembers(): Promise<Map<string, PromptSwitch[]>> {
    const used = new Map<string, PromptSwitch[]>();
    for (const target of await this.preferenceTargets()) {
      const raw = await this.rawPreferences(target, true);
      if (raw.prompts === undefined && raw.promptOverride === undefined)
        continue;
      const choice = await this.choose(target, raw);
      const switches = switchesFor(raw, choice.id).promptSwitches ?? [];
      if (switches.length)
        used.set(choice.id, [...(used.get(choice.id) ?? []), ...switches]);
    }
    return used;
  }

  /** Publish and migrate existing local differences only; inspect no history. */
  async reconcilePromptMembers(
    definitions: Map<string, PlayPresetDefinition>,
    previousDefinitions?: Map<string, PlayPresetDefinition>,
  ): Promise<void> {
    for (const target of await this.preferenceTargets()) {
      const raw = await this.rawPreferences(target, true);
      if (raw.prompts === undefined && raw.promptOverride === undefined)
        continue;
      const choice = await this.choose(target, raw);
      const definition = definitions.get(choice.id);
      if (definition === undefined) continue;
      const store = target.kind === "world" ? this.#worlds : this.#content;
      const previous = switchesFor(raw, choice.id).promptSwitches ?? [];
      const oldDefinition = previousDefinitions?.get(choice.id);
      const next = normalizeMemberSwitches(previous, definition, oldDefinition);
      if (
        raw.prompts === undefined &&
        JSON.stringify(next) === JSON.stringify(previous)
      )
        continue;
      await store.updatePreferences(target.id, async (current) => {
        const currentChoice = await this.choose(target, current);
        if (currentChoice.id !== choice.id) return current;
        const switches = normalizeMemberSwitches(
          switchesFor(current, choice.id).promptSwitches ?? [],
          definition,
          oldDefinition,
        );
        const updated = { ...current };
        delete updated.prompts;
        delete updated.promptOverride;
        if (switches.length)
          updated.promptOverride = { presetId: choice.id, switches };
        return updated;
      });
    }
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
        const group = orderedPromptGroup(
          entry,
          builtin === undefined ? [] : [builtin],
        );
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
          defaultEnabled: (
            binding.definition[
              surface === "play" ? "playPrompts" : "authorPrompts"
            ] ?? []
          ).some(
            (item) =>
              promptArrangementKey(item) === key &&
              (item.kind === "world" || item.enabled),
          ),
          ...(group === undefined ? {} : { group }),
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
  const switches =
    preferences.promptOverride?.presetId === id
      ? preferences.promptOverride.switches
      : preferences.prompts?.find(({ presetId }) => presetId === id)?.switches;
  return switches === undefined ? {} : { promptSwitches: switches };
}

function ignorePresetError(error: unknown): undefined {
  if (!(error instanceof FileNativePlayPresetError)) throw error;
}

function normalizeMemberSwitches(
  switches: PromptSwitch[],
  definition: PlayPresetDefinition,
  previousDefinition?: PlayPresetDefinition,
): PromptSwitch[] {
  return (["play", "author"] as const).flatMap((surface) => {
    const property = surface === "play" ? "playPrompts" : "authorPrompts";
    const entryMapFor = (members: readonly OrderedPlayPrompt[] = []) =>
      new Map(members.map((entry) => [promptArrangementKey(entry), entry]));
    const entryMap = entryMapFor(definition[property]);
    const oldMap =
      previousDefinition === undefined
        ? entryMap
        : entryMapFor(previousDefinition[property]);
    const catalog =
      surface === "play"
        ? builtinPlayPrompts("en")
        : builtinAuthorPrompts("en");
    const groupOf = (key: string, entries: typeof entryMap) => {
      const entry = entries.get(key);
      // A removed builtin still has its known catalog group.
      return entry === undefined
        ? catalog.find((item) => "builtin:" + item.id === key)?.group
        : orderedPromptGroup(entry, catalog);
    };
    const currentGroup = (key: string) => groupOf(key, entryMap);
    const oldGroup = (key: string) => groupOf(key, oldMap);
    const matching = switches.filter(
      (item) =>
        item.surface === surface &&
        entryMap.has(item.entry) &&
        oldGroup(item.entry) === currentGroup(item.entry),
    );
    const previousChosen = new Map<string, string>();
    // A removed or regrouped local selection must not strand its old
    // siblings' passive off switches and suppress the new default.
    for (const item of switches) {
      if (item.surface !== surface || !item.enabled) continue;
      const group = oldGroup(item.entry);
      if (group !== undefined) previousChosen.set(group, item.entry);
    }
    const chosen = new Map<string, string>();
    for (const item of matching) {
      const group = currentGroup(item.entry);
      if (group !== undefined && item.enabled) chosen.set(group, item.entry);
    }
    return matching.filter((item) => {
      const group = currentGroup(item.entry);
      if (group === undefined) return true;
      if (chosen.has(group))
        return chosen.get(group) === item.entry && item.enabled;
      return !previousChosen.has(group);
    });
  });
}

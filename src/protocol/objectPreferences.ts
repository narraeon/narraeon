import type {
  PlayBehavior,
  PromptGroup,
} from "../shared/ordered-play-prompts.ts";
import type { WorkspaceStamp } from "./playWorkspace.ts";
export interface ObjectTarget {
  kind: "package" | "world";
  id: string;
}

export type ObjectPromptSurface = "play" | "author";

export interface PromptSwitch {
  surface: ObjectPromptSurface;
  entry: string;
  enabled: boolean;
}

export interface ObjectPreferences {
  presetId?: string;
  connectionId?: string;
  promptOverride?: { presetId: string; switches: PromptSwitch[] };
  /** Read only during migration of the released preference file. */
  prompts?: { presetId: string; switches: PromptSwitch[] }[];
}

export type ObjectPreferenceChange =
  | { kind: "preset"; id: string | null }
  | { kind: "connection"; id: string | null }
  | {
      kind: "prompt";
      presetId: string;
      surface: ObjectPromptSurface;
      entry: string;
      enabled: boolean | null;
    }
  | {
      kind: "prompt-group";
      presetId: string;
      surface: ObjectPromptSurface;
      group: PromptGroup;
      /** null follows defaults, false disables the current members; an ID selects it. */
      selection: string | false | null;
    };

export interface EffectiveObjectChoice {
  source: "workspace" | "local";
  id: string | null;
  name: string | null;
}

export interface ObjectPromptChoice {
  entry: string;
  name: string;
  enabled: boolean;
  defaultEnabled: boolean;
  group?: PromptGroup;
  applies: boolean;
  required: boolean;
  local: boolean | null;
}

export interface ObjectPreferencesView {
  viewStamp?: Pick<WorkspaceStamp, "instance" | "version">;
  preset: Omit<EffectiveObjectChoice, "source"> & {
    source: "local" | "recommendation" | "fallback";
    revision: string | null;
    unknownTemplateKey?: string;
  };
  connection: EffectiveObjectChoice & { available: boolean };
  prompts: Record<ObjectPromptSurface, ObjectPromptChoice[]>;
  /** Effective behavior of the applicable play members. */
  playBehavior?: PlayBehavior;
}

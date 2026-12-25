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
  applies: boolean;
  required: boolean;
  local: boolean | null;
}

export interface ObjectPreferencesView {
  viewStamp?: Pick<WorkspaceStamp, "instance" | "version">;
  preset: Omit<EffectiveObjectChoice, "source"> & {
    source: "workspace" | "local" | "recommendation" | "fallback";
    revision: string | null;
    disabled?: true;
    unknownTemplateKey?: string;
  };
  connection: EffectiveObjectChoice & { available: boolean };
  prompts: Record<ObjectPromptSurface, ObjectPromptChoice[]>;
}

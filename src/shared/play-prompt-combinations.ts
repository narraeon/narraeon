import type { PromptGroup } from "./ordered-play-prompts.ts";

/**
 * First-party starting combinations. These are ordinary option-group
 * selections, not stored gameplay/interaction modes, and are shared with the
 * guided UI so selecting a combination matches its recommended preset.
 */
const roleplay = {
  person: "play.person-second",
  viewpoint: "play.viewpoint-limited",
  continue: "play.continue-stage",
  agency: "play.agency-default",
} as const;

const director = {
  person: "play.person-ensemble",
  viewpoint: "play.viewpoint-omniscient",
  continue: "play.continue-director",
  agency: "play.agency-director",
} as const;

export const playPromptCombinations = {
  "roleplay-prose": {
    groups: { ...roleplay, stop: "play.stop-beat", format: "play.prose" },
  },
  "roleplay-coplay": {
    groups: {
      ...roleplay,
      agency: "play.agency-open",
      stop: "play.stop-beat",
      format: "play.prose",
    },
  },
  "director-prose": {
    groups: { ...director, stop: "play.stop-ensemble", format: "play.prose" },
  },
  "roleplay-dialogue": {
    groups: {
      ...roleplay,
      continue: "play.continue-advance",
      agency: "play.agency-strict",
      stop: "play.stop-dialogue",
      format: "play.format-dialogue",
    },
  },
  "director-dialogue": {
    groups: {
      ...director,
      stop: "play.stop-dialogue",
      format: "play.format-dialogue",
    },
  },
} as const satisfies Record<string, { groups: Record<PromptGroup, string> }>;

export type PlayPromptCombinationId = keyof typeof playPromptCombinations;

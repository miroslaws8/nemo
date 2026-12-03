import { z } from "zod";
import { foundSkillProblem } from "../../agent-skills";
import { INLINE_AGENT_LOOK_FIELDS, inlineSkill } from "../../inline-agent";
import { bare } from "../agent/tools";
import type {
  IAgentStepSettings,
  IAuthorAgentLook,
  IInlineAgent,
  IModelTool,
} from "../../types";

// pnpm author's agent look (docs/guide.md → Writing a test with AI): for what an exact step cannot
// prove (layout, wording, "anything broken"), the author ends its draft with an inline `agent`
// step. It is never run while the author walks: the draft's verification runs it. It only looks
// (read_only, the inline step's default), and it is offered only where an agent step may run.

export const AGENT_LOOK_TOOL = "agent_look";

/** What agent_look takes: the inline step's do (required), fail_if and checks; never a safety. */
export const agentLookSchema = z.strictObject({ ...INLINE_AGENT_LOOK_FIELDS });

/** A tier's settings that decide where an agent look may go (e2e.config.yaml tiers). */
type ITierFlags = Readonly<
  Record<string, { agent: boolean; read_only: boolean }>
>;

/**
 * The tier a draft with an agent look gets: the first one (in the config's order) with
 * `agent: true` that the environment allows; for a draft that writes, one that is not read_only.
 * Chosen by these settings, never by a tier's name. Null: none.
 */
export function agentLookTier(
  tiers: ITierFlags,
  allowedTiers: readonly string[] | null,
  writes: boolean
): string | null {
  const found = Object.entries(tiers).find(
    ([name, flags]) =>
      flags.agent &&
      (allowedTiers === null || allowedTiers.includes(name)) &&
      !(writes && flags.read_only)
  );
  return found === undefined ? null : found[0];
}

/** The tier agent_look is offered for: ai.agent is set and an agent tier is allowed; else null. */
export function agentLookOfferedTier(
  agentSettings: IAgentStepSettings | null,
  tiers: ITierFlags,
  allowedTiers: readonly string[] | null
): string | null {
  return agentSettings === null
    ? null
    : agentLookTier(tiers, allowedTiers, false);
}

/** The inline agent step a look becomes: read_only, as the inline step's default. */
export function inlineAgentOfLook(look: IAuthorAgentLook): IInlineAgent {
  return { ...look, safety: "read_only" };
}

/** Why the inline step built from the look could not run (as the loader checks it); null: it can. */
export function agentLookProblem(
  look: IAuthorAgentLook,
  testTitle: string
): string | null {
  return foundSkillProblem(inlineSkill(inlineAgentOfLook(look), testTitle));
}

export function agentLookToolOf(): IModelTool {
  return {
    name: AGENT_LOOK_TOOL,
    description:
      "End the test with an AI agent that looks at the page the test reached, for what no exact step can prove (layout, wording, anything broken): do (what it does and looks at), optional fail_if (what fails the test) and checks (yes/no questions). It only looks; it is not run now but in the draft's verification. Call it at most once (a later call replaces it), then still assert and finish.",
    schema: {
      ...bare(z.toJSONSchema(agentLookSchema, { io: "input" })),
      type: "object",
    },
  };
}

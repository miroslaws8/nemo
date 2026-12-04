import type { ITierInfo, ITierNeeds } from "./types";

function satisfies(tier: ITierInfo, needs: ITierNeeds): boolean {
  return (!needs.writes || !tier.readOnly) && (!needs.agent || tier.agent);
}

/** The tier a test belongs in: its own while it satisfies, else the first (in config order) that
 * does, else its own. Reads the tiers' flags, never their names. */
export function tierFor(
  current: string | null,
  needs: ITierNeeds,
  tiers: ITierInfo[]
): string {
  const own = tiers.find((tier) => tier.name === current);
  if (own !== undefined && satisfies(own, needs)) {
    return own.name;
  }
  const first = tiers.find((tier) => satisfies(tier, needs));
  if (first !== undefined) {
    return first.name;
  }
  return current ?? tiers[0]?.name ?? "";
}

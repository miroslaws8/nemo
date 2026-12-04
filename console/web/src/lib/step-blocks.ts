import type { ITarget } from "@shared/types";

/** A step's arguments as an element, when they are a map (a target form's args). */
export function asTarget(value: unknown): Partial<ITarget> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Partial<ITarget>)
    : null;
}

/** A step's arguments as a map of fields, or an empty one when they are a scalar. */
export function asFields(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? { ...value }
    : {};
}

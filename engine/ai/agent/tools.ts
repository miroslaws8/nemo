import { z } from "zod";
import type { IModelTool } from "../../types";

// Tool plumbing an agent shares (pnpm author, the explore step): a step as a tool taking `{ args }`.

/** A JSON Schema without its "$schema" keys: tool parameters are a schema's body only. */
export function bare(schema: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _dialect, ...body } = schema;
  return body;
}

export function argsTool(
  name: string,
  description: string,
  args: z.ZodType
): IModelTool {
  return {
    name,
    description,
    schema: {
      type: "object",
      properties: { args: bare(z.toJSONSchema(args, { io: "input" })) },
      required: ["args"],
      additionalProperties: false,
    },
  };
}

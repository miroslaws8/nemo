import type { IMcpTool, IMcpToolDefinition } from "../types";

/** Wraps a typed tool so the registry can hold every tool behind one shape. */
export function defineMcpTool<TArgs>(
  definition: IMcpToolDefinition<TArgs>
): IMcpTool {
  return {
    name: definition.name,
    title: definition.title,
    description: definition.description,
    input: definition.input,
    output: definition.output,
    heavy: definition.heavy,
    annotations: definition.annotations,
    run: (args, context) =>
      definition.run(definition.input.parse(args), context),
  };
}

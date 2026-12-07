import type { IMcpTool } from "../types";
import { agentTool } from "./tools/agent";
import { checkTool } from "./tools/check";
import { listTestsTool } from "./tools/list-tests";
import { testTool } from "./tools/test";
import { validateTool } from "./tools/validate";

// The tools nemo mcp serves, in the order tools/list lists them: one file per tool in tools/.
export const MCP_TOOLS: readonly IMcpTool[] = [
  checkTool,
  agentTool,
  testTool,
  listTestsTool,
  validateTool,
];

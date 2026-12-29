import { enforceOutputBudget } from "./output-budget";
import { failureFromError } from "./service-errors";
import type { ToolResult } from "./tool-result";

/** Runs a read-only tool handler, maps thrown service errors and enforces the output size cap. */
export async function runReadTool(
  tool: string,
  maxChars: number,
  handler: () => Promise<ToolResult>,
): Promise<ToolResult> {
  try {
    const result = await handler();
    return enforceOutputBudget(result as unknown as Record<string, unknown>, maxChars) as unknown as ToolResult;
  } catch (error) {
    const failure = failureFromError(tool, error);
    return enforceOutputBudget(failure as unknown as Record<string, unknown>, maxChars) as unknown as ToolResult;
  }
}

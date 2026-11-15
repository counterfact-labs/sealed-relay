import { join } from "node:path";

// Keep this owner beside the standalone reproduction tool so a published snapshot uses the same paths.
export function reviewedWorkspaceAlias(root: string, support = false): Record<string, string> {
  return { "@counterfact-labs/analysis-core": join(root, "packages/core/src"),
    ...support ? { "@counterfact-labs/setup-pings": join(root, "packages/setup-pings/src/client.ts"),
      "@counterfact-labs/setup-pings/contract": join(root, "packages/setup-pings/src/contract.ts") } : {} };
}

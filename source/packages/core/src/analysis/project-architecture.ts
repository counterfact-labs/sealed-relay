import type { AnalyzedGraph } from "../data/schema";
import { projectArchitectureSchema, type ProjectArchitecture } from "../contracts/public-report-schema";
export { PROJECT_ARCHITECTURE_BYTES, projectArchitectureSchema, type ProjectArchitecture } from "../contracts/public-report-schema";

/** A map is optional; invalid metadata must not prevent saving a paid analysis's findings. */
export function projectArchitecture(graph: AnalyzedGraph | undefined): ProjectArchitecture | undefined {
  if (!graph?.nodes.length) return undefined;
  // Internal node ids contain repository keys, including absolute local folder paths.
  const ids = new Map(graph.nodes.map((node, index) => [node.id, `node-${index + 1}`]));
  const projected = { version: 1, nodes: graph.nodes.map(node => ({
    id: ids.get(node.id), label: node.label, kind: node.kind,
    files: (node.files ?? []).map(file => ({ path: file.path, role: file.role, ...(file.label === undefined ? {} : { label: file.label }) })),
    tools: (node.tools ?? []).map(tool => ({ label: tool.label, ...(tool.source === undefined ? {} : { source: tool.source }) })),
  })), edges: graph.edges.map(edge => ({ from: ids.get(edge.from), to: ids.get(edge.to), kind: edge.kind })) };
  const parsed = projectArchitectureSchema.safeParse(projected);
  return parsed.success ? parsed.data : undefined;
}

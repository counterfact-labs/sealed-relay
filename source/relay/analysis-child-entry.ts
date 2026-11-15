import { startAnalysisChild } from "./analysis-child";

// The native spawner owns stdio, confinement and lifetime; failures carry no private diagnostics.
void startAnalysisChild().catch(() => {});

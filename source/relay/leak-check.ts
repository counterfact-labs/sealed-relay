import { checkDisclosure } from "@counterfact-labs/analysis-core/requests/disclosure";
import type { LeakCheck } from "./handle";

// The relay supplies its opened registry; customer inputs never become protected corpus.
export const checkLeak: LeakCheck = checkDisclosure;

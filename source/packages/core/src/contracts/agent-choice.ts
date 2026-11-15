import { z } from "zod";
import { selectionPathSchema } from "./selection-paths";

// A root folder is represented by a dot by the existing chooser.
export const agentChoiceSchema = z.strictObject({ kind: z.enum(["choose_agent", "no_agent", "choose_scope"]),
  candidates: z.array(z.strictObject({ folder: z.union([z.literal("."), selectionPathSchema]),
    label: z.string().optional(), files: z.array(selectionPathSchema).optional(),
    reason: selectionPathSchema }).readonly()).readonly(),
  skippedPrompts: z.array(selectionPathSchema).nonempty().readonly().optional(),
}).refine(choice => choice.skippedPrompts === undefined || choice.kind === "no_agent").readonly();
export type AgentChoice = z.infer<typeof agentChoiceSchema>;

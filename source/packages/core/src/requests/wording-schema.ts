import { z } from "zod";
import { description } from "../llm/description-ref";

// Required strings leave room for the rest of the nested provider grammar.
function wireWording(key: "finding-wording-headline" | "finding-wording-if-left") {
  const value: z.ZodType<string | undefined> = z.string();
  return value.describe(description(key)).catch(undefined);
}

export const wordingWireFields = {
  headline: wireWording("finding-wording-headline"),
  ifLeft: wireWording("finding-wording-if-left"),
};

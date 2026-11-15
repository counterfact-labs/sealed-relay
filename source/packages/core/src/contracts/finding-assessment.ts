import { z } from "zod";

// Saved metadata can be returned to its private owner; this schema makes no quality decisions.
export const findingAssessmentSchema = z.strictObject({ fingerprint: z.string(), support: z.enum(["complete", "incomplete"]),
  confidence: z.enum(["sure", "not sure"]), weak: z.boolean(), reason: z.string() });
export type FindingAssessment = z.infer<typeof findingAssessmentSchema>;
export type FindingConfidence = FindingAssessment["confidence"];

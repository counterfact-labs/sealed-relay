import { z } from "zod";

// Source coordinates are shared data, independent of commands and session transport.
export const analysisSourcePath = z.string().min(1).refine(value => !/[\\\0\r\n]/.test(value) && !/^(?:\/|[a-zA-Z]:)/.test(value)
  && value.split("/").every(part => part !== "" && part !== "." && part !== ".."));
export const analysisSourceHash = z.string().regex(/^[a-f0-9]{64}$/);
export const analysisSourceCommit = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/).nullable();

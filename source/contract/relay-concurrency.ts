import { z } from "zod";

export const maxRelayConcurrency = 64;
export const defaultRelayConcurrency = 4;
export const relayConcurrency = z.number().int().min(1).max(maxRelayConcurrency);

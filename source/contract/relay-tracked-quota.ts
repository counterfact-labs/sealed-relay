import { z } from "zod";

export const globalTrackedLimit = 4096;
export const reservationTrackedLimit = 128;
export const defaultClientTrackedLimit = 128;
// A client cannot retain more identities than the whole process can hold.
export const clientTrackedQuota = z.number().int().min(1).max(globalTrackedLimit);

import { z } from "zod";
import { hardwareModels } from "./hardware";

export const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const workloadHardware = z.enum(hardwareModels);

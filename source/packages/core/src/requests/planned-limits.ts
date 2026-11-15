// File sizes cannot bound line numbering, JSON escaping or graph expansion without rendering instructions.
// Inner guards omit provider serialization, and a byte/token ratio is not an upper bound.
// Reserve the existing wire ceilings without changing what execution admits.
export const PLANNED_INPUT_BYTES = 800000;
export const PLANNED_CALL_COUNT = 512;
export const PLANNED_INPUT_TOKENS = 200000;
export const PLANNED_OUTPUT_TOKENS = 64000;

/** Healthy model calls have room to finish while stalled work has a fixed ceiling. */
export const PASS_CALL_TIMEOUT_MS = 15 * 60_000;

export const RELAY_MAX_FRAME_BYTES = 2 * 1024 * 1024;

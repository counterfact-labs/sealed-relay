// The bootstrap and loader share this fixed local channel contract.
export const ENGINE_CONTROL_FD = 3;
export const ENGINE_SPAWN = 1;
export const ENGINE_KILL = 2;
export const ENGINE_CHANNEL_ADDON_PATH = "/nodejs/engine-channel.node";
export type EngineOperation = typeof ENGINE_SPAWN | typeof ENGINE_KILL;

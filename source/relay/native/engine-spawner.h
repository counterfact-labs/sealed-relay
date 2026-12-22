#ifndef CF_ENGINE_SPAWNER_H
#define CF_ENGINE_SPAWNER_H

#include <stdint.h>

#define CF_ENGINE_CONTROL_FD 3
#ifdef CF_ENGINE_RESOURCE_SLOTS
#define CF_ENGINE_MAX_CHILDREN CF_ENGINE_RESOURCE_SLOTS
#else
#define CF_ENGINE_MAX_CHILDREN 32
#endif
#define CF_ENGINE_CONTROL_CONTRACT 2
#define CF_ENGINE_CONTROL_TIMEOUT_MS 5000
#define CF_ENGINE_NODE_ENV "NODE_ENV=production"
#define CF_ENGINE_THREADPOOL_ENV "UV_THREADPOOL_SIZE=4"
// Initialization is chunked; this independent native backstop bounds the assembled sealed memfd.
#define CF_ENGINE_MEMORY_FILE_LIMIT (8U * 1024U * 1024U)

enum cf_engine_operation { CF_ENGINE_SPAWN = 1, CF_ENGINE_KILL = 2, CF_ENGINE_RESOURCES = 3
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
    , CF_ENGINE_STAGING_SPAWN = 4, CF_ENGINE_STAGING_SNAPSHOT = 5
#endif
};
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
// Versioned staging extension; ordinary contract-2 packets retain their exact shape.
struct cf_engine_staging_snapshot {
    uint32_t status, version, slot, id, pid, members, last_id, last_pid, wait_status, reserved;
    uint64_t oom_kill, current;
};
#endif

// The x86-64 image uses four little-endian words and never accepts extra fields or descriptors.
// Spawn sends id zero; the spawner allocates an id that is never reused. Kill sends that id.
struct cf_engine_request { uint32_t operation, id, reserved[2]; };
struct cf_engine_response { uint32_t status, id, pid, reserved; };

struct cf_engine_resource_response { uint32_t status, id, pid, contract, slots, enforced; uint64_t memory_max, host_memory_budget, loader_headroom; char policy_sha256[64]; };

int cf_engine_start(int last_capability);
int cf_engine_prepare_root(void);
int cf_engine_landlock(int mount_fallback);
int cf_engine_install_filter(void);
int cf_engine_finish_runtime(void);

#endif

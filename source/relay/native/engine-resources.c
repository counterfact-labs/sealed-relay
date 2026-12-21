#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include <errno.h>
#include <fcntl.h>
#include <linux/magic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/statfs.h>
#include <unistd.h>

#if !defined(CF_ENGINE_RESOURCE_SLOTS) || CF_ENGINE_RESOURCE_SLOTS < 1 || CF_ENGINE_RESOURCE_SLOTS > 32
#error Reviewed finite engine resource slots required
#endif
#if !defined(CF_ENGINE_MEMORY_MAX) || CF_ENGINE_MEMORY_MAX < 1
#error Reviewed engine total memory limit required
#endif
#if !defined(CF_ENGINE_HOST_MEMORY_BUDGET) || CF_ENGINE_HOST_MEMORY_BUDGET < 1 || !defined(CF_ENGINE_LOADER_HEADROOM) || CF_ENGINE_LOADER_HEADROOM < 1
#error Reviewed host memory budget and loader headroom required
#endif
_Static_assert(CF_ENGINE_MEMORY_MAX <= (CF_ENGINE_HOST_MEMORY_BUDGET - CF_ENGINE_LOADER_HEADROOM) / CF_ENGINE_RESOURCE_SLOTS &&
    CF_ENGINE_HOST_MEMORY_BUDGET > CF_ENGINE_LOADER_HEADROOM, "Engine slots and loader headroom exceed host budget");
#ifndef CF_ENGINE_POLICY_SHA256
#error Reviewed resource policy hash required
#endif

enum cf_resource_fd { CF_PROCS, CF_LIMIT, CF_SWAP, CF_OOM, CF_CURRENT, CF_EVENTS, CF_RESOURCE_FDS };
struct cf_resource_slot { int fd[CF_RESOURCE_FDS]; };
static struct cf_resource_slot cf_slots[CF_ENGINE_RESOURCE_SLOTS];
static int cf_resources_initialized;

static int cf_resource_read(int fd, char *value, size_t capacity) {
    ssize_t size = pread(fd, value, capacity - 1, 0);
    if (size < 0 || (size_t)size >= capacity - 1) return -1;
    value[size] = 0;
    return 0;
}
static int cf_resource_equal(int fd, const char *wanted) {
    char value[128];
    if (cf_resource_read(fd, value, sizeof(value)) != 0) return -1;
    size_t length = strlen(value);
    if (length && value[length - 1] == '\n') value[length - 1] = 0;
    return strcmp(value, wanted) ? -1 : 0;
}
static int cf_resource_write(int fd, const char *value) {
    size_t length = strlen(value);
    return pwrite(fd, value, length, 0) == (ssize_t)length ? 0 : -1;
}
static int cf_resource_set(int fd, const char *value) {
    return cf_resource_write(fd, value) == 0 && cf_resource_equal(fd, value) == 0 ? 0 : -1;
}
static int cf_resource_open(int directory, const char *name, int flags) {
    return openat(directory, name, flags | O_CLOEXEC | O_NOFOLLOW);
}
static void cf_resources_close(void) {
    if (!cf_resources_initialized) return;
    for (size_t i = 0; i < CF_ENGINE_RESOURCE_SLOTS; i++) {
        int *fds = cf_slots[i].fd;
        for (size_t j = 0; j < CF_RESOURCE_FDS; j++) {
            if (fds[j] >= 0) close(fds[j]);
            fds[j] = -1;
        }
    }
    cf_resources_initialized = 0;
}
static int cf_resources_empty(size_t slot) {
    if (slot >= CF_ENGINE_RESOURCE_SLOTS || !cf_resources_initialized) return -1;
    char value[128];
    // Reaping the sole process closes its memfds and prevents PID reuse from moving another process.
    return cf_resource_read(cf_slots[slot].fd[CF_PROCS], value, sizeof(value)) == 0 && !value[0] ? 0 : -1;
}
static int cf_resources_verify(void) {
    char limit[32], current[128], events[1024];
    snprintf(limit, sizeof(limit), "%llu", (unsigned long long)CF_ENGINE_MEMORY_MAX);
    for (size_t i = 0; i < CF_ENGINE_RESOURCE_SLOTS; i++) {
        struct cf_resource_slot *slot = &cf_slots[i];
        if (cf_resource_equal(slot->fd[CF_LIMIT], limit) != 0 || cf_resource_equal(slot->fd[CF_SWAP], "0") != 0 ||
            cf_resource_equal(slot->fd[CF_OOM], "1") != 0 || cf_resource_read(slot->fd[CF_CURRENT], current, sizeof(current)) != 0 ||
            !current[0] || strspn(current, "0123456789\n") != strlen(current) ||
            cf_resource_read(slot->fd[CF_EVENTS], events, sizeof(events)) != 0 || !strstr(events, "oom_kill ")) return -1;
    }
    return 0;
}
static int cf_resources_place(size_t slot, pid_t pid) {
    char value[32];
    if (pid <= 0 || cf_resources_empty(slot) != 0 || cf_resources_verify() != 0) return -1;
    snprintf(value, sizeof(value), "%ld", (long)pid);
    // cgroup.procs uses the credentials captured when this descriptor was opened, before privilege drop.
    return cf_resource_set(cf_slots[slot].fd[CF_PROCS], value);
}

static int cf_resource_members(int fd, pid_t first, pid_t second) {
    char value[128], *end, *at = value;
    if (cf_resource_read(fd, value, sizeof(value)) != 0) return -1;
    int seen_first = 0, seen_second = 0;
    while (*at) {
        errno = 0;
        long pid = strtol(at, &end, 10);
        if (errno || end == at || (*end && *end != '\n')) return -1;
        if (pid == first && !seen_first) seen_first = 1;
        else if (pid == second && !seen_second) seen_second = 1;
        else return -1;
        at = *end ? end + 1 : end;
    }
    return seen_first && seen_second ? 0 : -1;
}
// Refuse before changing cgroups if the reviewed aggregate budget cannot fit this host.
static int cf_resources_host_memory(int root) {
    char value[8192];
    int fd = open("/proc/meminfo", O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) return -1;
    int read = cf_resource_read(fd, value, sizeof(value));
    close(fd);
    unsigned long long kb = 0;
    int end = 0;
    if (read != 0 || sscanf(value, "MemTotal: %llu kB%n", &kb, &end) != 1 || end == 0 ||
        (value[end] && value[end] != '\n') || kb > UINT64_MAX / 1024 || kb * 1024 < CF_ENGINE_HOST_MEMORY_BUDGET) return -1;
    fd = cf_resource_open(root, "memory.max", O_RDONLY);
    if (fd < 0) return -1;
    read = cf_resource_read(fd, value, sizeof(value));
    close(fd);
    if (read != 0) return -1;
    if (!strcmp(value, "max\n") || !strcmp(value, "max")) return 0;
    size_t digits = strspn(value, "0123456789");
    if (!digits || (value[digits] && strcmp(value + digits, "\n"))) return -1;
    errno = 0;
    unsigned long long limit = strtoull(value, NULL, 10);
    return !errno && limit >= CF_ENGINE_HOST_MEMORY_BUDGET ? 0 : -1;
}
static int cf_resources_prepare(pid_t parent) {
    int root = -1, host = -1, host_procs = -1, controllers = -1, subtree = -1, position = -1, directory = -1;
    int result = -1, root_procs = -1;
    char value[1024], pid[32];
    memset(cf_slots, 0xff, sizeof(cf_slots));
    cf_resources_initialized = 1;
    struct statfs filesystem;
    root = open("/sys/fs/cgroup", O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
    if (root < 0 || fstatfs(root, &filesystem) != 0 || filesystem.f_type != CGROUP2_SUPER_MAGIC || cf_resources_host_memory(root) != 0) goto done;
    position = open("/proc/self/cgroup", O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (position < 0 || cf_resource_equal(position, "0::/") != 0) goto done;
    controllers = cf_resource_open(root, "cgroup.controllers", O_RDONLY);
    if (controllers < 0 || cf_resource_read(controllers, value, sizeof(value)) != 0) goto done;
    int memory = 0;
    char *cursor = NULL;
    for (char *name = strtok_r(value, " \n", &cursor); name; name = strtok_r(NULL, " \n", &cursor)) if (!strcmp(name, "memory")) memory = 1;
    root_procs = cf_resource_open(root, "cgroup.procs", O_RDONLY);
    if (!memory || root_procs < 0 || cf_resource_members(root_procs, getpid(), parent) != 0 || mkdirat(root, "cf-host", 0700) != 0) goto done;
    host = cf_resource_open(root, "cf-host", O_RDONLY | O_DIRECTORY);
    if (host < 0 || (host_procs = cf_resource_open(host, "cgroup.procs", O_RDWR)) < 0) goto done;
    // Empty the delegated parent before enabling its domain controller. Both processes are still trusted C.
    snprintf(pid, sizeof(pid), "%ld", (long)parent);
    if (parent <= 0 || cf_resource_write(host_procs, pid) != 0) goto done;
    snprintf(pid, sizeof(pid), "%ld", (long)getpid());
    if (cf_resource_write(host_procs, pid) != 0 || cf_resource_members(host_procs, getpid(), parent) != 0 ||
        cf_resource_read(root_procs, value, sizeof(value)) != 0 || value[0]) goto done;
    subtree = cf_resource_open(root, "cgroup.subtree_control", O_RDWR);
    if (subtree < 0 || cf_resource_write(subtree, "+memory") != 0 ||
        cf_resource_read(subtree, value, sizeof(value)) != 0 || !strstr(value, "memory")) goto done;
    for (size_t i = 0; i < CF_ENGINE_RESOURCE_SLOTS; i++) {
        char name[32], limit[32];
        snprintf(name, sizeof(name), "cf-engine-%zu", i);
        if (mkdirat(root, name, 0700) != 0 || (directory = cf_resource_open(root, name, O_RDONLY | O_DIRECTORY)) < 0) goto done;
        struct cf_resource_slot *slot = &cf_slots[i];
        slot->fd[CF_PROCS] = cf_resource_open(directory, "cgroup.procs", O_RDWR);
        slot->fd[CF_LIMIT] = cf_resource_open(directory, "memory.max", O_RDWR);
        slot->fd[CF_SWAP] = cf_resource_open(directory, "memory.swap.max", O_RDWR);
        slot->fd[CF_OOM] = cf_resource_open(directory, "memory.oom.group", O_RDWR);
        slot->fd[CF_CURRENT] = cf_resource_open(directory, "memory.current", O_RDONLY);
        slot->fd[CF_EVENTS] = cf_resource_open(directory, "memory.events", O_RDONLY);
        close(directory); directory = -1;
        if (slot->fd[CF_PROCS] < 0 || slot->fd[CF_LIMIT] < 0 || slot->fd[CF_SWAP] < 0 || slot->fd[CF_OOM] < 0 || slot->fd[CF_CURRENT] < 0 || slot->fd[CF_EVENTS] < 0) goto done;
        snprintf(limit, sizeof(limit), "%llu", (unsigned long long)CF_ENGINE_MEMORY_MAX);
        if (cf_resource_set(slot->fd[CF_LIMIT], limit) != 0 || cf_resource_set(slot->fd[CF_SWAP], "0") != 0 ||
            cf_resource_set(slot->fd[CF_OOM], "1") != 0 || cf_resources_empty(i) != 0) goto done;
    }
    result = cf_resources_verify();
done:
    if (directory >= 0) close(directory);
    if (root_procs >= 0) close(root_procs);
    if (subtree >= 0) close(subtree);
    if (controllers >= 0) close(controllers);
    if (host_procs >= 0) close(host_procs);
    if (host >= 0) close(host);
    if (position >= 0) close(position);
    if (root >= 0) close(root);
    // Groups live for this container, never across boots. Failed startup is fatal, so it cannot reuse partial setup.
    if (result != 0) cf_resources_close();
    return result;
}

#ifdef CF_STAGING_NATIVE_ACCEPTANCE
// Kernel counters are unsigned decimal. Never accept truncation, duplicates, signs or overflow.
static int cf_resource_unsigned(const char *text, size_t length, uint64_t *value) {
    if (!length) return -1;
    uint64_t result = 0;
    for (size_t i = 0; i < length; i++) {
        if (text[i] < '0' || text[i] > '9' || result > (9007199254740991ULL - (unsigned)(text[i] - '0')) / 10) return -1;
        result = result * 10 + (unsigned)(text[i] - '0');
    }
    *value = result;
    return 0;
}
static int cf_resources_snapshot(size_t slot, struct cf_engine_staging_snapshot *out) {
    if (slot >= CF_ENGINE_RESOURCE_SLOTS || cf_resources_verify() != 0) return -1;
    char value[1024];
    if (cf_resource_read(cf_slots[slot].fd[CF_CURRENT], value, sizeof(value)) != 0) return -1;
    size_t length = strlen(value);
    if (length && value[length - 1] == '\n') length--;
    if (cf_resource_unsigned(value, length, &out->current) != 0) return -1;
    if (cf_resource_read(cf_slots[slot].fd[CF_PROCS], value, sizeof(value)) != 0) return -1;
    out->members = 0;
    for (char *at = value; *at;) {
        char *end = strchr(at, '\n');
        if (!end) end = at + strlen(at);
        uint64_t member;
        if (cf_resource_unsigned(at, (size_t)(end - at), &member) != 0 || !member || member > INT32_MAX) return -1;
        out->members++;
        at = *end ? end + 1 : end;
    }
    if (cf_resource_read(cf_slots[slot].fd[CF_EVENTS], value, sizeof(value)) != 0) return -1;
    int found = 0;
    for (char *at = value; *at;) {
        char *end = strchr(at, '\n');
        if (!end) return -1;
        if (!strncmp(at, "oom_kill ", 9)) {
            if (found++ || cf_resource_unsigned(at + 9, (size_t)(end - at - 9), &out->oom_kill) != 0) return -1;
        }
        at = end + 1;
    }
    return found == 1 ? 0 : -1;
}
#endif

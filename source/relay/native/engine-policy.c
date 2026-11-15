#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include "engine-spawner.h"
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <linux/audit.h>
#include <linux/capability.h>
#include <linux/filter.h>
#include <linux/landlock.h>
#include <linux/magic.h>
#include <limits.h>
#include <linux/sched.h>
#include <linux/seccomp.h>
#include <poll.h>
#include <sched.h>
#include <signal.h>
#include <stddef.h>
#include <stdio.h>
#include <string.h>
#include <sys/mount.h>
#include <sys/ioctl.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <sys/syscall.h>
#include <sys/vfs.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>

#if !defined(__linux__) || !defined(__x86_64__) || defined(__ILP32__)
#error Unsupported engine architecture
#endif

// The image selects this fallback at build time. A loader environment cannot weaken confinement.
#ifndef CF_ENGINE_MOUNT_ONLY
#define CF_ENGINE_MOUNT_ONLY 0
#endif
#if CF_ENGINE_MOUNT_ONLY != 0 && CF_ENGINE_MOUNT_ONLY != 1
#error Invalid engine mount fallback
#endif

_Static_assert(sizeof(struct cf_engine_request) == 16, "fixed engine request");
_Static_assert(sizeof(struct cf_engine_response) == 16, "fixed engine response");

// These are the shared libraries used by the pinned Node binary, rather than whole system folders.
static const char *const cf_engine_runtime_files[] = {
    "/lib64/ld-linux-x86-64.so.2",
    "/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2",
    "/usr/lib/x86_64-linux-gnu/libdl.so.2",
    "/usr/lib/x86_64-linux-gnu/libstdc++.so.6",
    "/usr/lib/x86_64-linux-gnu/libm.so.6",
    "/usr/lib/x86_64-linux-gnu/libgcc_s.so.1",
    "/usr/lib/x86_64-linux-gnu/libpthread.so.0",
    "/usr/lib/x86_64-linux-gnu/libc.so.6",
    NULL,
};

static int cf_engine_readonly_bind(const char *source, const char *target) {
    struct stat original, bound;
    struct statvfs flags;
    const unsigned long required = ST_RDONLY | ST_NOSUID | ST_NODEV;
    return stat(source, &original) == 0 && mount(source, target, NULL, MS_BIND, NULL) == 0 &&
        mount(NULL, target, NULL, MS_REMOUNT | MS_BIND | MS_RDONLY | MS_NOSUID | MS_NODEV, NULL) == 0 &&
        stat(target, &bound) == 0 && original.st_dev == bound.st_dev && original.st_ino == bound.st_ino &&
        statvfs(target, &flags) == 0 && (flags.f_flag & required) == required ? 0 : -1;
}

int cf_engine_prepare_root(void) {
    static const char root[] = "/tmp/cf-engine-root";
    const char *const namespaces[] = { "/proc/self/ns/net", "/proc/self/ns/ipc", "/proc/self/ns/mnt" };
    struct stat previous[3], current, old_temporary, temporary, private_root;
    for (size_t i = 0; i < 3; i++) if (stat(namespaces[i], &previous[i]) != 0) return -1;
    if (unshare(CLONE_NEWNET | CLONE_NEWIPC | CLONE_NEWNS) != 0) return -1;
    for (size_t i = 0; i < 3; i++) {
        if (stat(namespaces[i], &current) != 0 ||
            (current.st_dev == previous[i].st_dev && current.st_ino == previous[i].st_ino)) return -1;
    }
    if (stat("/tmp", &old_temporary) != 0 ||
        mount(NULL, "/", NULL, MS_REC | MS_PRIVATE, NULL) != 0 ||
        mount("tmpfs", "/tmp", "tmpfs", MS_NOSUID | MS_NODEV | MS_NOEXEC, "mode=0700,size=4m") != 0 ||
        stat("/tmp", &temporary) != 0 || temporary.st_dev == old_temporary.st_dev ||
        mkdir(root, 0755) != 0 ||
        mount("tmpfs", root, "tmpfs", MS_NOSUID | MS_NODEV, "mode=0755,size=4m") != 0) return -1;
    struct statfs filesystem;
    if (stat(root, &private_root) != 0 || private_root.st_dev == temporary.st_dev ||
        statfs(root, &filesystem) != 0 || filesystem.f_type != TMPFS_MAGIC) return -1;
    const char *const directories[] = { "/nodejs", "/lib64", "/usr", "/usr/lib", "/usr/lib/x86_64-linux-gnu", "/old-root", NULL };
    char target[256];
    for (size_t i = 0; directories[i]; i++) {
        int size = snprintf(target, sizeof(target), "%s%s", root, directories[i]);
        if (size < 0 || (size_t)size >= sizeof(target) || mkdir(target, 0755) != 0) return -1;
    }
    if (snprintf(target, sizeof(target), "%s/nodejs", root) < 0 || cf_engine_readonly_bind("/nodejs", target) != 0) return -1;
    for (size_t i = 0; cf_engine_runtime_files[i]; i++) {
        struct stat info;
        if (stat(cf_engine_runtime_files[i], &info) != 0 || !S_ISREG(info.st_mode)) return -1;
        int size = snprintf(target, sizeof(target), "%s%s", root, cf_engine_runtime_files[i]);
        if (size < 0 || (size_t)size >= sizeof(target)) return -1;
        int fd = open(target, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0444);
        if (fd < 0) return -1;
        close(fd);
        if (cf_engine_readonly_bind(cf_engine_runtime_files[i], target) != 0) return -1;
    }
    char link[16];
    if (snprintf(target, sizeof(target), "%s/lib", root) < 0 || symlink("usr/lib", target) != 0 ||
        readlink(target, link, sizeof(link)) != 7 || memcmp(link, "usr/lib", 7) != 0 ||
        chdir(root) != 0 || syscall(SYS_pivot_root, ".", "old-root") != 0 || chdir("/") != 0 ||
        umount2("/old-root", MNT_DETACH) != 0 || rmdir("/old-root") != 0 ||
        mount(NULL, "/", NULL, MS_REMOUNT | MS_RDONLY | MS_NOSUID | MS_NODEV, NULL) != 0) return -1;
    struct statvfs flags;
    const unsigned long required = ST_RDONLY | ST_NOSUID | ST_NODEV;
    if (stat("/", &current) != 0 || current.st_dev != private_root.st_dev || current.st_ino != private_root.st_ino ||
        statvfs("/", &flags) != 0 || (flags.f_flag & required) != required ||
        stat("/old-root", &current) != -1 || errno != ENOENT) return -1;
    // No old-root descriptor survives, so neither paths nor inherited handles can reveal host files.
    return 0;
}

static int cf_engine_landlock_rule(int ruleset, const char *path, uint64_t access) {
    int fd = open(path, O_PATH | O_CLOEXEC);
    if (fd < 0) return -1;
    struct landlock_path_beneath_attr rule = { .allowed_access = access, .parent_fd = fd };
    int status = (int)syscall(SYS_landlock_add_rule, ruleset, LANDLOCK_RULE_PATH_BENEATH, &rule, 0);
    close(fd);
    return status;
}

int cf_engine_landlock(int mount_fallback) {
    int abi = (int)syscall(SYS_landlock_create_ruleset, NULL, 0, LANDLOCK_CREATE_RULESET_VERSION);
    // ABI 3 adds truncation control; accepting an older ruleset would leave a write operation unhandled.
    if (abi < 3) {
        if (mount_fallback == 1 && (abi >= 0 || errno == ENOSYS || errno == EOPNOTSUPP)) return 0;
        errno = ENOTSUP;
        return -1;
    }
    struct landlock_ruleset_attr policy = { .handled_access_fs = (LANDLOCK_ACCESS_FS_TRUNCATE << 1) - 1 };
    int ruleset = (int)syscall(SYS_landlock_create_ruleset, &policy, sizeof(policy), 0);
    if (ruleset < 0) return -1;
    int status = cf_engine_landlock_rule(ruleset, "/nodejs", LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_READ_DIR);
    if (status == 0) status = cf_engine_landlock_rule(ruleset, "/nodejs/bin/node", LANDLOCK_ACCESS_FS_EXECUTE);
    for (size_t i = 0; status == 0 && cf_engine_runtime_files[i]; i++) {
        // Linux opens Node's ELF interpreter for execution too. No engine code runs until the
        // public bootstrap's final filter has forbidden every further exec on every thread.
        uint64_t access = LANDLOCK_ACCESS_FS_READ_FILE | (i == 0 ? LANDLOCK_ACCESS_FS_EXECUTE : 0);
        status = cf_engine_landlock_rule(ruleset, cf_engine_runtime_files[i], access);
    }
    if (status == 0) status = (int)syscall(SYS_landlock_restrict_self, ruleset, 0);
    close(ruleset);
    return status;
}

// Both profiles default to refusal. Only the public spawner may fork processes and transfer sockets.
#define CF_STMT(code, k) ((struct sock_filter)BPF_STMT(code, k))
#define CF_BRANCH(offset) ((offset) + 0 * sizeof(char[(offset) >= 0 && (offset) <= UCHAR_MAX ? 1 : -1]))
#define CF_JUMP(code, k, yes, no) ((struct sock_filter)BPF_JUMP(code, k, CF_BRANCH(yes), CF_BRANCH(no)))
#ifndef CF_ENGINE_FILTER_CAPACITY
#define CF_ENGINE_FILTER_CAPACITY 512
#endif
#define CF_ADD(value) do { \
    if (length >= sizeof(code) / sizeof(code[0])) { errno = E2BIG; return -1; } \
    code[length++] = (value); \
} while (0)
#define CF_ALLOW(name) do { \
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_##name, 0, 1)); \
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW)); \
} while (0)
#define CF_ARG(index) offsetof(struct seccomp_data, args[index])

static int cf_engine_skip(struct sock_filter *code, size_t length, size_t index) {
    if (index >= length || length - index - 1 > UCHAR_MAX) { errno = E2BIG; return -1; }
    code[index].jf = (unsigned char)(length - index - 1);
    return 0;
}

static int cf_engine_no_new_privileges(void) {
    int enabled = prctl(PR_GET_NO_NEW_PRIVS, 0, 0, 0, 0);
    if ((enabled != 0 && enabled != 1) ||
        (enabled == 0 && prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0)) return -1;
    return prctl(PR_GET_NO_NEW_PRIVS, 0, 0, 0, 0) == 1 ? 0 : -1;
}

static int cf_engine_filter(int spawner) {
    struct sock_filter code[CF_ENGINE_FILTER_CAPACITY];
    size_t length = 0;
    CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, arch)));
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, AUDIT_ARCH_X86_64, 1, 0));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS));
    CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)));
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JSET | BPF_K, 0x40000000U, 0, 1));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS));
    // libc must fall back to clone, where the thread flags are visible to the filter.
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_clone3, 0, 1));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | ENOSYS));
    const uint32_t threads = CLONE_VM | CLONE_FS | CLONE_FILES | CLONE_SIGHAND | CLONE_THREAD |
        CLONE_SYSVSEM | CLONE_SETTLS | CLONE_PARENT_SETTID | CLONE_CHILD_CLEARTID;
    size_t clone_check = length;
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_clone, 0, 0));
    CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(0) + 4));
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0, 1, 0));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
    CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(0)));
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, threads, 0, 1));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
    if (spawner) {
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, CLONE_CHILD_SETTID | CLONE_CHILD_CLEARTID | SIGCHLD, 0, 1));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
    }
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
    if (cf_engine_skip(code, length, clone_check) != 0) return -1;
    // Addressless sendto is the ordinary write path for an already connected socket.
    size_t sendto_check = length;
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_sendto, 0, 0));
    CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(4) + 4));
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0, 1, 0));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
    CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(4)));
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0, 1, 0));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
    if (cf_engine_skip(code, length, sendto_check) != 0) return -1;
    if (!spawner) {
        // Node can signal its own worker threads, but cannot send a signal to another engine.
        size_t signal_check = length;
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_tgkill, 0, 0));
        CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(0) + 4));
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0, 1, 0));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
        CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(0)));
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (uint32_t)getpid(), 1, 0));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
        if (cf_engine_skip(code, length, signal_check) != 0) return -1;
    } else {
        CF_ALLOW(tgkill); CF_ALLOW(kill); CF_ALLOW(fork); CF_ALLOW(wait4); CF_ALLOW(waitid); CF_ALLOW(sendmsg);
        size_t socketpair_check = length;
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_socketpair, 0, 0));
        CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(0)));
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, AF_UNIX, 1, 0));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
        CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(1)));
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SOCK_STREAM | SOCK_CLOEXEC, 1, 0));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
        if (cf_engine_skip(code, length, socketpair_check) != 0) return -1;
    }
    // prctl has privileged operations as well as harmless thread naming and one-way hardening.
    size_t prctl_check = length;
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_prctl, 0, 0));
    CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(0)));
    const int harmless[] = { PR_SET_NAME, PR_GET_NAME, PR_GET_DUMPABLE, PR_GET_NO_NEW_PRIVS,
        PR_GET_SECCOMP, PR_GET_PDEATHSIG };
    for (size_t i = 0; i < sizeof(harmless) / sizeof(harmless[0]); i++) {
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (uint32_t)harmless[i], 0, 1));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
    }
    if (spawner) {
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, PR_SET_PDEATHSIG, 0, 4));
        CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(1)));
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SIGKILL, 0, 1));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
    }
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, PR_SET_DUMPABLE, 0, 3));
    CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(1)));
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0, 0, 1));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
    if (cf_engine_skip(code, length, prctl_check) != 0) return -1;
    // Limits are private to one engine. A shared uid must not allow changing another engine's limits.
    if (!spawner) {
        size_t limits_check = length;
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_prlimit64, 0, 0));
        CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(0) + 4));
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0, 1, 0));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
        CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(0)));
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0, 2, 0));
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (uint32_t)getpid(), 1, 0));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
        if (cf_engine_skip(code, length, limits_check) != 0) return -1;
    } else CF_ALLOW(prlimit64);
    const int clocks[] = { SYS_clock_gettime, SYS_clock_getres, SYS_clock_nanosleep };
    for (size_t i = 0; i < sizeof(clocks) / sizeof(clocks[0]); i++) {
        size_t clock_check = length;
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (uint32_t)clocks[i], 0, 0));
        if (!spawner) {
            // Negative clock IDs encode a process or thread ID. Only the per-thread bit (4)
            // confines lookup to our own threads; process clocks expose peer CPU use exactly.
            CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(0)));
            CF_ADD(CF_JUMP(BPF_JMP | BPF_JSET | BPF_K, 0x80000000U, 0, 2));
            CF_ADD(CF_JUMP(BPF_JMP | BPF_JSET | BPF_K, 4U, 1, 0));
            CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
        }
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
        if (cf_engine_skip(code, length, clock_check) != 0) return -1;
    }
    // File locking and asynchronous signal owners can carry data between otherwise separate engines.
    size_t fcntl_check = length;
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_fcntl, 0, 0));
    CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(1)));
    const int descriptor_commands[] = { F_GETFD, F_SETFD, F_GETFL, F_DUPFD, F_DUPFD_CLOEXEC, F_GET_SEALS, F_ADD_SEALS };
    for (size_t i = 0; i < sizeof(descriptor_commands) / sizeof(descriptor_commands[0]); i++) {
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (uint32_t)descriptor_commands[i], 0, 1));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
    }
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, F_SETFL, 1, 0));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
    CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(2)));
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JSET | BPF_K, O_ASYNC, 0, 1));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
    if (cf_engine_skip(code, length, fcntl_check) != 0) return -1;
    size_t ioctl_check = length;
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_ioctl, 0, 0));
    CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, CF_ARG(1)));
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, FIONREAD, 0, 1));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
    CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, FIONBIO, 0, 1));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
    if (cf_engine_skip(code, length, ioctl_check) != 0) return -1;
#if CF_ENGINE_MOUNT_ONLY
    // Without Landlock, path opens must not request mutations even before the read-only mount check.
    const int opens[] = { SYS_open, SYS_openat };
    for (size_t i = 0; i < sizeof(opens) / sizeof(opens[0]); i++) {
        size_t open_check = length;
        uint32_t flags = i == 0 ? CF_ARG(1) : CF_ARG(2);
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (uint32_t)opens[i], 0, 0));
        CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, flags + 4));
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0, 1, 0));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
        CF_ADD(CF_STMT(BPF_LD | BPF_W | BPF_ABS, flags));
        CF_ADD(CF_JUMP(BPF_JMP | BPF_JSET | BPF_K,
            O_ACCMODE | O_CREAT | O_TRUNC | O_APPEND | (O_TMPFILE & ~O_DIRECTORY), 0, 1));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
        CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW));
        if (cf_engine_skip(code, length, open_check) != 0) return -1;
    }
#endif
    CF_ALLOW(read); CF_ALLOW(write); CF_ALLOW(readv); CF_ALLOW(writev); CF_ALLOW(pread64); CF_ALLOW(pwrite64);
    CF_ALLOW(preadv); CF_ALLOW(pwritev); CF_ALLOW(close); CF_ALLOW(close_range); CF_ALLOW(fstat); CF_ALLOW(newfstatat); CF_ALLOW(statx);
    CF_ALLOW(stat); CF_ALLOW(lstat); CF_ALLOW(lseek); CF_ALLOW(open); CF_ALLOW(openat); CF_ALLOW(access);
    CF_ALLOW(faccessat); CF_ALLOW(faccessat2);
    CF_ALLOW(readlink); CF_ALLOW(readlinkat); CF_ALLOW(getdents64); CF_ALLOW(getcwd); CF_ALLOW(ftruncate);
    CF_ALLOW(fsync); CF_ALLOW(fdatasync);
    CF_ALLOW(dup); CF_ALLOW(dup2); CF_ALLOW(dup3); CF_ALLOW(pipe); CF_ALLOW(pipe2);
    CF_ALLOW(mmap); CF_ALLOW(mprotect); CF_ALLOW(munmap); CF_ALLOW(brk); CF_ALLOW(mremap); CF_ALLOW(madvise);
    CF_ALLOW(msync); CF_ALLOW(mincore);
    CF_ALLOW(rt_sigaction); CF_ALLOW(rt_sigprocmask); CF_ALLOW(rt_sigreturn); CF_ALLOW(sigaltstack);
    CF_ALLOW(futex); CF_ALLOW(set_robust_list); CF_ALLOW(rseq); CF_ALLOW(arch_prctl); CF_ALLOW(set_tid_address);
    CF_ALLOW(sched_yield); CF_ALLOW(sched_getaffinity);
    CF_ALLOW(getpid); CF_ALLOW(gettid); CF_ALLOW(getppid); CF_ALLOW(getuid); CF_ALLOW(geteuid); CF_ALLOW(getgid);
    CF_ALLOW(getegid); CF_ALLOW(getgroups);
    CF_ALLOW(getrandom); CF_ALLOW(gettimeofday); CF_ALLOW(time);
    CF_ALLOW(nanosleep);
    CF_ALLOW(getrlimit); CF_ALLOW(setrlimit); CF_ALLOW(getrusage); CF_ALLOW(times); CF_ALLOW(sysinfo); CF_ALLOW(uname);
    CF_ALLOW(poll); CF_ALLOW(ppoll); CF_ALLOW(select); CF_ALLOW(pselect6); CF_ALLOW(epoll_create);
    CF_ALLOW(epoll_create1); CF_ALLOW(epoll_ctl);
    CF_ALLOW(epoll_wait); CF_ALLOW(epoll_pwait); CF_ALLOW(eventfd); CF_ALLOW(eventfd2); CF_ALLOW(recvfrom);
    CF_ALLOW(recvmsg); CF_ALLOW(shutdown);
    CF_ALLOW(getsockname); CF_ALLOW(getpeername); CF_ALLOW(getsockopt); CF_ALLOW(setsockopt); CF_ALLOW(memfd_create); CF_ALLOW(membarrier);
    // The public Node bootstrap adds a second filter after loading, to forbid every later exec.
    CF_ALLOW(seccomp); CF_ALLOW(execve); CF_ALLOW(exit); CF_ALLOW(exit_group); CF_ALLOW(restart_syscall);
    CF_ADD(CF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM));
    struct sock_fprog program = { .len = (unsigned short)length, .filter = code };
    return cf_engine_no_new_privileges() == 0 &&
        syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, 0, &program) == 0 &&
        prctl(PR_GET_SECCOMP, 0, 0, 0, 0) == SECCOMP_MODE_FILTER ? 0 : -1;
}

int cf_engine_install_filter(void) { return cf_engine_filter(0); }

#undef CF_STMT
#undef CF_JUMP
#undef CF_BRANCH
#undef CF_ADD
#undef CF_ALLOW
#undef CF_ARG

static int cf_engine_no_dumps(void) {
    struct rlimit core = { 0, 0 }, actual;
    return setrlimit(RLIMIT_CORE, &core) == 0 && getrlimit(RLIMIT_CORE, &actual) == 0 &&
        !actual.rlim_cur && !actual.rlim_max && prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) == 0 &&
        prctl(PR_GET_DUMPABLE, 0, 0, 0, 0) == 0 ? 0 : -1;
}

int cf_engine_finish_runtime(void) {
    // exec resets dumpability, so the public bootstrap restores it before accepting any engine code.
    // Node has already opened its socket. Freeze descriptor flags now so shared /dev/null descriptions
    // cannot carry a bit from one engine to another, including through a duplicate descriptor.
    struct sock_filter filter[] = {
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, arch)),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, AUDIT_ARCH_X86_64, 1, 0),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
        BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, 0x40000000U, 0, 1),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_execve, 0, 1),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_execveat, 0, 1),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_fcntl, 0, 4),
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[1])),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, F_SETFL, 0, 1),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_ioctl, 0, 4),
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[1])),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, FIONBIO, 0, 1),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    };
    struct sock_fprog program = { .len = sizeof(filter) / sizeof(filter[0]), .filter = filter };
    return cf_engine_no_new_privileges() == 0 && cf_engine_no_dumps() == 0 &&
        syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC, &program) == 0 ? 0 : -1;
}

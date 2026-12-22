#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include "engine-spawner.h"
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <linux/capability.h>
#include <poll.h>
#include <signal.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/sysmacros.h>
#include <sys/wait.h>
#include <unistd.h>
#ifndef CF_ENGINE_UID
#error Reviewed engine identity required
#endif

#ifndef CF_ENGINE_POLICY_EXTERNAL
// The single-input bootstrap build shares the same policy as the Node bridge.
#include "engine-policy.c"
#endif
#if defined(CF_ENGINE_RESOURCE_SLOTS) && !defined(CF_ENGINE_RESOURCES_EXTERNAL)
#include "engine-resources.c"
#endif

_Static_assert(sizeof(struct cf_engine_request) == 16, "fixed engine request");
_Static_assert(sizeof(struct cf_engine_response) == 16, "fixed engine response");
_Static_assert(sizeof(struct cf_engine_resource_response) == 112, "fixed engine resource response");

// The spawner drops to a separate identity so it cannot read the loader's group-readable files.
static int cf_engine_drop_privileges(int last) {
    for (int capability = 0; capability <= last; capability++)
        if (prctl(PR_CAPBSET_DROP, capability, 0, 0, 0) != 0) return -1;
    if (prctl(PR_CAP_AMBIENT, PR_CAP_AMBIENT_CLEAR_ALL, 0, 0, 0) != 0 || setgroups(0, NULL) != 0 ||
        setresgid(CF_ENGINE_UID, CF_ENGINE_UID, CF_ENGINE_UID) != 0 || setresuid(CF_ENGINE_UID, CF_ENGINE_UID, CF_ENGINE_UID) != 0) return -1;
    struct __user_cap_header_struct header = { _LINUX_CAPABILITY_VERSION_3, 0 };
    struct __user_cap_data_struct capabilities[2] = {{0}, {0}};
    if (syscall(SYS_capset, &header, capabilities) != 0 || syscall(SYS_capget, &header, capabilities) != 0) return -1;
    for (size_t i = 0; i < 2; i++)
        if (capabilities[i].effective || capabilities[i].permitted || capabilities[i].inheritable) return -1;
    uid_t real_uid, effective_uid, saved_uid;
    gid_t real_gid, effective_gid, saved_gid;
    if (getresuid(&real_uid, &effective_uid, &saved_uid) != 0 || getresgid(&real_gid, &effective_gid, &saved_gid) != 0 ||
        real_uid != CF_ENGINE_UID || effective_uid != CF_ENGINE_UID || saved_uid != CF_ENGINE_UID ||
        real_gid != CF_ENGINE_UID || effective_gid != CF_ENGINE_UID || saved_gid != CF_ENGINE_UID || getgroups(0, NULL) != 0) return -1;
    for (int capability = 0; capability <= last; capability++)
        if (prctl(PR_CAPBSET_READ, capability, 0, 0, 0) != 0 ||
            prctl(PR_CAP_AMBIENT, PR_CAP_AMBIENT_IS_SET, capability, 0, 0) != 0) return -1;
    return 0;
}

static int cf_engine_reply(int control, uint32_t status, uint32_t id, pid_t pid, int descriptor) {
    struct cf_engine_response response = { status, id, (uint32_t)pid, 0 };
    struct iovec vector = { &response, sizeof(response) };
    union { struct cmsghdr alignment; char bytes[CMSG_SPACE(sizeof(int))]; } ancillary = {0};
    struct msghdr message = { .msg_iov = &vector, .msg_iovlen = 1 };
    if (descriptor >= 0) {
        message.msg_control = ancillary.bytes;
        message.msg_controllen = sizeof(ancillary.bytes);
        struct cmsghdr *rights = CMSG_FIRSTHDR(&message);
        rights->cmsg_level = SOL_SOCKET; rights->cmsg_type = SCM_RIGHTS; rights->cmsg_len = CMSG_LEN(sizeof(int));
        memcpy(CMSG_DATA(rights), &descriptor, sizeof(descriptor));
    }
    return sendmsg(control, &message, MSG_NOSIGNAL) == (ssize_t)sizeof(response) ? 0 : -1;
}

struct cf_engine_child { uint32_t id; pid_t pid; int monitor; };
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
#ifndef CF_ENGINE_RESOURCE_SLOTS
#error Staging acceptance requires measured resource slots
#endif
static struct cf_engine_staging_snapshot cf_last[CF_ENGINE_MAX_CHILDREN];
static void cf_engine_reaped(struct cf_engine_child *child, size_t slot, int status) {
    cf_last[slot].last_id = child->id;
    cf_last[slot].last_pid = (uint32_t)child->pid;
    cf_last[slot].wait_status = (uint32_t)status;
}
#endif

static int cf_engine_parent(pid_t parent) {
    int signal = 0;
    return prctl(PR_SET_PDEATHSIG, SIGKILL, 0, 0, 0) == 0 &&
        prctl(PR_GET_PDEATHSIG, &signal, 0, 0, 0) == 0 && signal == SIGKILL &&
        getppid() == parent ? 0 : -1;
}

static int cf_engine_release(struct cf_engine_child *child, size_t slot) {
    close(child->monitor);
    memset(child, 0, sizeof(*child));
#ifdef CF_ENGINE_RESOURCE_SLOTS
    return cf_resources_empty(slot);
#else
    (void)slot;
    return 0;
#endif
}
static int cf_engine_stop(struct cf_engine_child *child, size_t slot) {
    if (!child->pid) return 0;
    if (kill(child->pid, SIGKILL) != 0 && errno != ESRCH) return -1;
    pid_t waited;
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
    int wait_status;
    do { waited = waitpid(child->pid, &wait_status, 0); } while (waited < 0 && errno == EINTR);
    if (waited == child->pid) cf_engine_reaped(child, slot, wait_status);
#else
    do { waited = waitpid(child->pid, NULL, 0); } while (waited < 0 && errno == EINTR);
#endif
    if (waited != child->pid) return -1;
    return cf_engine_release(child, slot);
}

static _Noreturn void cf_engine_exec(int socket, pid_t parent
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
    , int staging
#endif
) {
#ifdef CF_ENGINE_RESOURCE_SLOTS
    // Parent death must kill even a child still waiting for placement.
    if (cf_engine_parent(parent) != 0) _exit(125);
    char release;
    // The trusted child cannot exec Node until its parent has placed and read back the finite slot.
    ssize_t received;
    do { received = read(socket, &release, 1); } while (received < 0 && errno == EINTR);
    if (received != 1 || release != 'R') _exit(125);
#endif
    if (cf_engine_parent(parent) != 0 ||
        dup2(socket, CF_ENGINE_CONTROL_FD) != CF_ENGINE_CONTROL_FD ||
        syscall(SYS_close_range, 4U, ~0U, 0U) != 0 || cf_engine_no_dumps() != 0 || cf_engine_install_filter() != 0) _exit(125);
    char *const argv[] = { "/nodejs/bin/node", "--max-old-space-size=128", "--experimental-vm-modules", "--no-warnings", "/nodejs/engine-bootstrap.mjs",
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
        staging ? "--cf-staging-native" : NULL,
#endif
        NULL };
    char *const environment[] = { CF_ENGINE_NODE_ENV, CF_ENGINE_THREADPOOL_ENV, NULL };
    execve(argv[0], argv, environment);
    _exit(125);
}

static _Noreturn void cf_engine_loop(int control) {
    struct cf_engine_child children[CF_ENGINE_MAX_CHILDREN] = {{0}};
    uint32_t next_id = 1;
    for (;;) {
        struct pollfd waiting[CF_ENGINE_MAX_CHILDREN + 1];
        waiting[0] = (struct pollfd){ .fd = control, .events = POLLIN | POLLRDHUP };
        for (size_t i = 0; i < CF_ENGINE_MAX_CHILDREN; i++)
            waiting[i + 1] = (struct pollfd){ .fd = children[i].pid ? children[i].monitor : -1, .events = POLLRDHUP };
        int result = poll(waiting, CF_ENGINE_MAX_CHILDREN + 1, 100);
        if (result < 0 && errno == EINTR) continue;
        if (result < 0 || (waiting[0].revents & (POLLRDHUP | POLLHUP | POLLERR | POLLNVAL))) break;
#ifdef CF_ENGINE_RESOURCE_SLOTS
        if (cf_resources_verify() != 0) break;
#endif
        for (size_t i = 0; i < CF_ENGINE_MAX_CHILDREN; i++) {
            if (!children[i].pid) continue;
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
            int wait_status;
            pid_t exited = waitpid(children[i].pid, &wait_status, WNOHANG);
            if (exited == children[i].pid) cf_engine_reaped(&children[i], i, wait_status);
#else
            pid_t exited = waitpid(children[i].pid, NULL, WNOHANG);
#endif
            if (exited == children[i].pid) { if (cf_engine_release(&children[i], i) != 0) goto finished; }
            else if (exited < 0 || (waiting[i + 1].revents & (POLLRDHUP | POLLHUP | POLLERR | POLLNVAL) && cf_engine_stop(&children[i], i) != 0)) goto finished;
        }
        if (!(waiting[0].revents & POLLIN)) continue;
        struct cf_engine_request request;
        struct iovec vector = { &request, sizeof(request) };
        // With no ancillary buffer the kernel closes unsolicited SCM_RIGHTS instead of installing them.
        struct msghdr message = { .msg_iov = &vector, .msg_iovlen = 1 };
        ssize_t size = recvmsg(control, &message, MSG_CMSG_CLOEXEC);
        if (size != (ssize_t)sizeof(request) || message.msg_flags & (MSG_TRUNC | MSG_CTRUNC) ||
            request.reserved[0] || request.reserved[1] ||
            (
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
              request.operation == CF_ENGINE_STAGING_SNAPSHOT ? 0 :
#endif
              request.operation == CF_ENGINE_KILL ? request.id == 0 : request.id != 0) ||
            (request.operation != CF_ENGINE_SPAWN && request.operation != CF_ENGINE_KILL && request.operation != CF_ENGINE_RESOURCES
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
             && request.operation != CF_ENGINE_STAGING_SPAWN && request.operation != CF_ENGINE_STAGING_SNAPSHOT
#endif
             )) break;
#ifdef CF_ENGINE_RESOURCE_SLOTS
        if (cf_resources_verify() != 0) break;
#endif
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
        if (request.operation == CF_ENGINE_STAGING_SNAPSHOT) {
            size_t slot = request.id - 1;
            struct cf_engine_staging_snapshot reply = { .status = EINVAL, .version = 1, .slot = (uint32_t)slot };
            if (slot < CF_ENGINE_MAX_CHILDREN) {
                reply = cf_last[slot];
                reply.version = 1; reply.slot = (uint32_t)slot;
                reply.id = children[slot].id; reply.pid = (uint32_t)children[slot].pid;
                if (cf_resources_snapshot(slot, &reply) != 0)
                    reply = (struct cf_engine_staging_snapshot){ .status = EIO, .version = 1, .slot = (uint32_t)slot };
            }
            // An observation failure refuses this request without interrupting other engines.
            if (send(control, &reply, sizeof(reply), MSG_NOSIGNAL) != (ssize_t)sizeof(reply)) break;
            continue;
        }
#endif
        if (request.operation == CF_ENGINE_RESOURCES) {
#ifdef CF_ENGINE_RESOURCE_SLOTS
            struct cf_engine_resource_response reply = { .pid = (uint32_t)getpid(), .contract = CF_ENGINE_CONTROL_CONTRACT,
                .slots = CF_ENGINE_RESOURCE_SLOTS, .enforced = 1, .memory_max = CF_ENGINE_MEMORY_MAX,
                .host_memory_budget = CF_ENGINE_HOST_MEMORY_BUDGET, .loader_headroom = CF_ENGINE_LOADER_HEADROOM };
            memcpy(reply.policy_sha256, CF_ENGINE_POLICY_SHA256, sizeof(reply.policy_sha256));
            if (send(control, &reply, sizeof(reply), MSG_NOSIGNAL) != (ssize_t)sizeof(reply)) break;
            continue;
#else
            break;
#endif
        }
        size_t matching = CF_ENGINE_MAX_CHILDREN, available = CF_ENGINE_MAX_CHILDREN;
        for (size_t i = 0; i < CF_ENGINE_MAX_CHILDREN; i++) {
            if (children[i].pid && children[i].id == request.id) matching = i;
            if (!children[i].pid && available == CF_ENGINE_MAX_CHILDREN) available = i;
        }
        if (request.operation == CF_ENGINE_KILL) {
            pid_t pid = matching < CF_ENGINE_MAX_CHILDREN ? children[matching].pid : 0;
            if (matching < CF_ENGINE_MAX_CHILDREN && cf_engine_stop(&children[matching], matching) != 0) break;
            if (cf_engine_reply(control, 0, request.id, pid, -1) != 0) break;
        } else if (available == CF_ENGINE_MAX_CHILDREN || next_id > INT32_MAX) {
            if (cf_engine_reply(control, EAGAIN, 0, 0, -1) != 0) break;
        } else {
#ifdef CF_ENGINE_RESOURCE_SLOTS
            if (cf_resources_verify() != 0 || cf_resources_empty(available) != 0) break;
#endif
            int pair[2];
            if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, pair) != 0) {
                if (cf_engine_reply(control, EIO, request.id, 0, -1) != 0) break;
                continue;
            }
            pid_t parent = getpid(), child = fork();
            if (child == 0) cf_engine_exec(pair[1], parent
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
                , request.operation == CF_ENGINE_STAGING_SPAWN
#endif
            );
            if (child < 0) {
                close(pair[0]); close(pair[1]);
                if (cf_engine_reply(control, EIO, request.id, 0, -1) != 0) break;
                continue;
            }
            uint32_t id = next_id++;
            children[available] = (struct cf_engine_child){ id, child, pair[1] };
#ifdef CF_ENGINE_RESOURCE_SLOTS
            if (cf_resources_place(available, child) != 0
#ifndef CF_STAGING_NATIVE_ACCEPTANCE
                || send(pair[0], "R", 1, MSG_NOSIGNAL) != 1
#endif
            ) {
                close(pair[0]);
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
                int wait_status;
                pid_t exited;
                do { exited = waitpid(child, &wait_status, WNOHANG); } while (exited < 0 && errno == EINTR);
                if (exited == child) {
                    cf_engine_reaped(&children[available], available, wait_status);
                    // A child can exit in trusted C before placement; retain only verified empty, healthy slots.
                    if (cf_engine_release(&children[available], available) != 0 || cf_resources_verify() != 0 ||
                        cf_engine_reply(control, EIO, 0, 0, -1) != 0) break;
                    continue;
                }
#endif
                break;
            }
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
            if (send(pair[0], "R", 1, MSG_NOSIGNAL) != 1) {
                close(pair[0]);
                if (cf_engine_stop(&children[available], available) != 0 || cf_engine_reply(control, EIO, 0, 0, -1) != 0) break;
                continue;
            }
#endif
#endif
            int status = cf_engine_reply(control, 0, id, child, pair[0]);
            close(pair[0]);
            if (status != 0) break;
        }
    }
finished:
    for (size_t i = 0; i < CF_ENGINE_MAX_CHILDREN; i++) (void)cf_engine_stop(&children[i], i);
#ifdef CF_ENGINE_RESOURCE_SLOTS
    cf_resources_close();
#endif
    close(control);
    _exit(0);
}

static _Noreturn void cf_engine_spawner(int control, int last, pid_t parent) {
    int null = open("/dev/null", O_RDWR | O_CLOEXEC);
    if (null < 0) goto failed;
    for (int fd = 0; fd < 3; fd++) {
        struct stat info;
        if (dup2(null, fd) != fd || fstat(fd, &info) != 0 || !S_ISCHR(info.st_mode) ||
            major(info.st_rdev) != 1 || minor(info.st_rdev) != 3) goto failed;
    }
    close(null);
#ifdef CF_ENGINE_RESOURCE_SLOTS
    if (cf_resources_prepare(parent) != 0) goto failed;
#endif
    if (cf_engine_parent(parent) != 0 ||
        cf_engine_prepare_root() != 0 || cf_engine_drop_privileges(last) != 0 ||
        cf_engine_parent(parent) != 0 ||
        cf_engine_no_new_privileges() != 0 ||
        cf_engine_no_dumps() != 0 || cf_engine_landlock(CF_ENGINE_MOUNT_ONLY) != 0 || cf_engine_filter(1) != 0) goto failed;
#ifdef CF_ENGINE_RESOURCE_SLOTS
    if (cf_resources_verify() != 0) goto failed;
#endif
    if (cf_engine_reply(control, 0, 0, getpid(), -1) != 0) _exit(125);
    cf_engine_loop(control);
failed:
    (void)cf_engine_reply(control, EPERM, 0, getpid(), -1);
    _exit(125);
}

int cf_engine_start(int last_capability) {
    int pair[2];
    if (socketpair(AF_UNIX, SOCK_SEQPACKET | SOCK_CLOEXEC, 0, pair) != 0) return -1;
    pid_t parent = getpid(), child = fork();
    if (child == 0) {
        close(pair[0]);
        if (dup3(pair[1], CF_ENGINE_CONTROL_FD, O_CLOEXEC) < 0 || syscall(SYS_close_range, 4U, ~0U, 0U) != 0) _exit(125);
        cf_engine_spawner(CF_ENGINE_CONTROL_FD, last_capability, parent);
    }
    close(pair[1]);
    if (child < 0) { close(pair[0]); return -1; }
    struct pollfd waiting = { .fd = pair[0], .events = POLLIN };
    struct cf_engine_response response;
    struct iovec vector = { &response, sizeof(response) };
    struct msghdr message = { .msg_iov = &vector, .msg_iovlen = 1 };
    int ready;
    do { ready = poll(&waiting, 1, CF_ENGINE_CONTROL_TIMEOUT_MS); } while (ready < 0 && errno == EINTR);
    if (ready != 1 || !(waiting.revents & POLLIN) || recvmsg(pair[0], &message, 0) != (ssize_t)sizeof(response) ||
        message.msg_flags & (MSG_TRUNC | MSG_CTRUNC) || response.status || response.id || response.pid != (uint32_t)child || response.reserved ||
        pair[0] != CF_ENGINE_CONTROL_FD || fcntl(pair[0], F_SETFD, 0) != 0) {
        close(pair[0]); (void)kill(child, SIGKILL);
        while (waitpid(child, NULL, 0) < 0 && errno == EINTR) {}
        errno = EPERM;
        return -1;
    }
    return pair[0];
}

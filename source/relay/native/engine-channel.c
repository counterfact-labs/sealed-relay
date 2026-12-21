#define _GNU_SOURCE
#include <node_api.h>
#include <uv.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/memfd.h>
#include <poll.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <unistd.h>
#include "engine-policy.c"

#if !defined(__linux__) || !defined(__x86_64__) || defined(__ILP32__)
#error Unsupported engine channel architecture
#endif

static napi_value refused(napi_env env) {
    napi_throw_error(env, "engine_channel_failed", "Engine channel refused");
    return NULL;
}

static int integer(napi_env env, napi_value value, uint32_t *out) {
    double number;
    return napi_get_value_double(env, value, &number) == napi_ok && number >= 0 && number <= INT32_MAX &&
        napi_get_value_uint32(env, value, out) == napi_ok && (double)*out == number;
}

#ifdef CF_STAGING_NATIVE_ACCEPTANCE
#include "engine-staging-channel.c"
#endif

struct channel_state;
struct control_watch {
    uv_timer_t timer;
    struct channel_state *owner;
    struct control_watch *next;
    napi_ref callback;
    uint64_t id;
    int control, fd;
};
struct channel_state { napi_env env; struct control_watch *watches; uint64_t next_watch; };

static void free_watch(uv_handle_t *handle) { free(handle->data); }
static void stop_watch(struct control_watch *watch) {
    struct channel_state *state = watch->owner;
    struct control_watch **at = &state->watches;
    while (*at && *at != watch) at = &(*at)->next;
    if (*at) *at = watch->next;
    (void)uv_timer_stop(&watch->timer);
    close(watch->fd);
    (void)napi_delete_reference(state->env, watch->callback);
    uv_close((uv_handle_t *)&watch->timer, free_watch);
}
static void observe_control(uv_timer_t *timer) {
    struct control_watch *watch = timer->data;
    struct pollfd item = { .fd = watch->fd, .events = POLLRDHUP };
    int result = poll(&item, 1, 0);
    if ((result >= 0 && !(item.revents & (POLLRDHUP | POLLHUP | POLLERR | POLLNVAL))) || (result < 0 && errno == EINTR)) return;
    napi_env env = watch->owner->env;
    napi_handle_scope scope;
    if (napi_open_handle_scope(env, &scope) != napi_ok) { stop_watch(watch); return; }
    napi_value callback, receiver, ignored;
    int ready = napi_get_reference_value(env, watch->callback, &callback) == napi_ok && napi_get_global(env, &receiver) == napi_ok;
    // Retire the duplicate and callback before notifying JavaScript, which can synchronously close control.
    stop_watch(watch);
    if (ready && napi_make_callback(env, NULL, receiver, callback, 0, NULL, &ignored) == napi_pending_exception) {
        napi_value error;
        if (napi_get_and_clear_last_exception(env, &error) == napi_ok) (void)napi_fatal_exception(env, error);
    }
    (void)napi_close_handle_scope(env, scope);
}
static struct channel_state *channel_state(napi_env env) {
    struct channel_state *state = NULL;
    if (napi_get_instance_data(env, (void **)&state) != napi_ok) return NULL;
    return state;
}
static uint64_t watch_control(napi_env env, int fd, napi_value callback) {
    struct channel_state *state = channel_state(env);
    if (!state || state->next_watch == UINT64_MAX) return 0;
    for (struct control_watch *at = state->watches; at; at = at->next) if (at->control == fd) return 0;
    struct control_watch *watch = calloc(1, sizeof(*watch));
    if (!watch) return 0;
    watch->fd = fcntl(fd, F_DUPFD_CLOEXEC, 3);
    uv_loop_t *loop;
    int type; socklen_t size = sizeof(type);
    if (watch->fd < 0 || getsockopt(watch->fd, SOL_SOCKET, SO_TYPE, &type, &size) != 0 || type != SOCK_SEQPACKET ||
        napi_get_uv_event_loop(env, &loop) != napi_ok || napi_create_reference(env, callback, 1, &watch->callback) != napi_ok) goto fail;
    if (uv_timer_init(loop, &watch->timer) != 0) goto fail;
    watch->timer.data = watch; watch->owner = state; watch->control = fd; watch->id = ++state->next_watch;
    watch->next = state->watches; state->watches = watch;
    if (uv_timer_start(&watch->timer, observe_control, 0, 50) != 0) { stop_watch(watch); return 0; }
    uv_unref((uv_handle_t *)&watch->timer);
    return watch->id;
fail:
    if (watch->fd >= 0) close(watch->fd);
    if (watch->callback) (void)napi_delete_reference(env, watch->callback);
    free(watch);
    return 0;
}
static void unwatch_control(napi_env env, int fd) {
    struct channel_state *state = channel_state(env);
    if (!state) return;
    for (struct control_watch *at = state->watches; at; at = at->next)
        if (at->control == fd) { stop_watch(at); return; }
}
static void unwatch_id(napi_env env, uint64_t id) {
    struct channel_state *state = channel_state(env);
    if (!state || !id) return;
    for (struct control_watch *at = state->watches; at; at = at->next)
        if (at->id == id) { stop_watch(at); return; }
}
static void dispose_channel_state(void *data) {
    struct channel_state *state = data;
    while (state->watches) stop_watch(state->watches);
    free(state);
}

static napi_value close_channel(napi_env env, napi_callback_info info) {
    size_t count = 1;
    napi_value args[1], result;
    uint32_t fd;
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 1 || !integer(env, args[0], &fd) || fd < 3)
        return refused(env);
    unwatch_control(env, (int)fd);
    // Wake an exchange holding a duplicate before releasing this descriptor number.
    (void)shutdown((int)fd, SHUT_RDWR);
    if (close((int)fd) != 0) return refused(env);
    if (napi_get_undefined(env, &result) != napi_ok) return refused(env);
    return result;
}

static napi_value prepare_control(napi_env env, napi_callback_info info) {
    size_t count = 1;
    napi_value args[1], result;
    uint32_t fd;
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 1 || !integer(env, args[0], &fd) || fd < 3)
        return refused(env);
    int flags = fcntl((int)fd, F_GETFD);
    if (flags < 0 || fcntl((int)fd, F_SETFD, flags | FD_CLOEXEC) != 0 || napi_get_undefined(env, &result) != napi_ok)
        return refused(env);
    return result;
}

static int64_t monotonic_ms(void) {
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) return -1;
    return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
}

static int wait_response(int fd) {
    int64_t start = monotonic_ms();
    if (start < 0) return 0;
    struct pollfd item = { .fd = fd, .events = POLLIN };
    for (;;) {
        int64_t now = monotonic_ms();
        if (now < 0 || now - start >= CF_ENGINE_CONTROL_TIMEOUT_MS) return 0;
        int ready = poll(&item, 1, (int)(CF_ENGINE_CONTROL_TIMEOUT_MS - (now - start)));
        if (ready < 0 && errno == EINTR) continue;
        return ready == 1 && (item.revents & POLLIN);
    }
}

struct exchange_work {
    napi_async_work work;
    napi_deferred deferred;
    int fd, received, ok;
    uint32_t op, id, response[4];
    uint64_t observation;
    struct cf_engine_resource_response resources;
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
    struct cf_engine_staging_snapshot staging;
#endif
};

// No Node APIs run here. The duplicate pins socket ownership until the worker has stopped using it.
static void execute_exchange(napi_env env, void *data) {
    (void)env;
    struct exchange_work *work = data;
    uint32_t op = work->op, id = work->id;
    const uint32_t request[4] = {op, id, 0, 0};
    if (send(work->fd, request, sizeof(request), MSG_NOSIGNAL | MSG_DONTWAIT) != sizeof(request) || !wait_response(work->fd)) goto done;
    uint32_t response[4] = {0};
    size_t expected = op == CF_ENGINE_RESOURCES ? sizeof(work->resources) : sizeof(response);
    void *destination = op == CF_ENGINE_RESOURCES ? (void *)&work->resources : response;
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
    if (op == CF_ENGINE_STAGING_SNAPSHOT) { expected = sizeof(work->staging); destination = &work->staging; }
    int spawn = op == CF_ENGINE_SPAWN || op == CF_ENGINE_STAGING_SPAWN;
#else
    int spawn = op == CF_ENGINE_SPAWN;
#endif
    struct iovec bytes = {destination, expected};
    union { struct cmsghdr align; char bytes[CMSG_SPACE(16 * sizeof(int))]; } ancillary;
    memset(&ancillary, 0, sizeof(ancillary));
    struct msghdr message = { .msg_iov = &bytes, .msg_iovlen = 1, .msg_control = ancillary.bytes, .msg_controllen = sizeof(ancillary.bytes) };
    ssize_t size = recvmsg(work->fd, &message, MSG_CMSG_CLOEXEC | MSG_DONTWAIT);
    int received = -1, descriptors = 0, invalid = 0;
    for (struct cmsghdr *part = CMSG_FIRSTHDR(&message); size >= 0 && part; part = CMSG_NXTHDR(&message, part)) {
        if (part->cmsg_level != SOL_SOCKET || part->cmsg_type != SCM_RIGHTS || part->cmsg_len < CMSG_LEN(0)) { invalid = 1; continue; }
        size_t length = part->cmsg_len - CMSG_LEN(0);
        if (length % sizeof(int)) invalid = 1;
        for (size_t i = 0; i < length / sizeof(int); i++) {
            int next;
            memcpy(&next, (char *)CMSG_DATA(part) + i * sizeof(int), sizeof(next));
            if (descriptors++ == 0) received = next; else close(next);
        }
    }
    if (size != (ssize_t)expected || message.msg_flags & (MSG_TRUNC | MSG_CTRUNC) || invalid) goto fail;
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
    if (op == CF_ENGINE_STAGING_SNAPSHOT) {
        struct cf_engine_staging_snapshot *r = &work->staging;
        if (descriptors || r->reserved || r->version != 1 || r->slot != id - 1 || r->status > INT32_MAX || r->id > INT32_MAX || r->pid > INT32_MAX ||
            r->members > INT32_MAX || r->last_id > INT32_MAX || r->last_pid > INT32_MAX || r->wait_status > 65535 ||
            r->oom_kill > 9007199254740991ULL || r->current > 9007199254740991ULL || (!r->id != !r->pid)) goto fail;
        if (r->status && (r->id || r->pid || r->members || r->last_id || r->last_pid || r->wait_status || r->oom_kill || r->current)) goto fail;
        work->ok = 1;
        goto done;
    }
#endif
    if (op == CF_ENGINE_RESOURCES) {
        struct cf_engine_resource_response *r = &work->resources;
        if (descriptors || r->status || r->id || !r->pid || r->pid > INT32_MAX || r->contract != CF_ENGINE_CONTROL_CONTRACT ||
            !r->slots || r->slots > 32 || r->enforced != 1 || !r->memory_max || r->memory_max > 9007199254740991ULL ||
            !r->host_memory_budget || r->host_memory_budget > 9007199254740991ULL || !r->loader_headroom ||
            r->host_memory_budget <= r->loader_headroom || r->memory_max > (r->host_memory_budget - r->loader_headroom) / r->slots) goto fail;
        for (size_t i = 0; i < sizeof(r->policy_sha256); i++)
            if (!((r->policy_sha256[i] >= '0' && r->policy_sha256[i] <= '9') || (r->policy_sha256[i] >= 'a' && r->policy_sha256[i] <= 'f'))) goto fail;
        work->ok = 1;
        goto done;
    }
    if (response[3]) goto fail;
    // Validate the wire reply here so TypeScript only classifies a checked native status as busy.
    if (response[0]) {
        if (!spawn || response[0] > INT32_MAX || response[1] || response[2] || descriptors) goto fail;
    } else if (response[1] == 0 || response[1] > INT32_MAX || (spawn && response[2] == 0) || response[2] > INT32_MAX ||
        (spawn ? descriptors != 1 : descriptors != 0 || response[1] != id)) goto fail;
    if (received >= 0) {
        if (received < 3) goto fail;
        int type;
        socklen_t length = sizeof(type);
        struct sockaddr_storage address;
        socklen_t address_length = sizeof(address);
        if (getsockopt(received, SOL_SOCKET, SO_TYPE, &type, &length) != 0 || type != SOCK_STREAM ||
            getsockname(received, (struct sockaddr *)&address, &address_length) != 0 || address.ss_family != AF_UNIX) goto fail;
    }
    memcpy(work->response, response, sizeof(response));
    work->received = received;
    work->ok = 1;
    goto done;
fail:
    if (received >= 0) close(received);
done:
    close(work->fd);
}

static void complete_exchange(napi_env env, napi_status status, void *data) {
    struct exchange_work *work = data;
    napi_value result, value;
    if (status != napi_ok || !work->ok || napi_create_object(env, &result) != napi_ok) goto fail;
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
    if (work->op == CF_ENGINE_STAGING_SNAPSHOT) {
        if (work->staging.status) {
            if (napi_create_uint32(env, work->staging.status, &value) != napi_ok || napi_set_named_property(env, result, "status", value) != napi_ok) goto fail;
            goto resolve;
        }
        const char *names[] = { "version", "slot", "id", "pid", "members", "lastId", "lastPid", "waitStatus", "oomKill", "currentBytes" };
        const double values[] = { work->staging.version, work->staging.slot, work->staging.id, work->staging.pid, work->staging.members,
            work->staging.last_id, work->staging.last_pid, work->staging.wait_status, (double)work->staging.oom_kill, (double)work->staging.current };
        for (size_t i = 0; i < sizeof(values) / sizeof(values[0]); i++)
            if (napi_create_double(env, values[i], &value) != napi_ok || napi_set_named_property(env, result, names[i], value) != napi_ok) goto fail;
        goto resolve;
    }
#endif
    if (work->op == CF_ENGINE_RESOURCES) {
        napi_value policy, readiness;
        if (napi_create_object(env, &policy) != napi_ok || napi_create_object(env, &readiness) != napi_ok) goto fail;
        const char *names[] = { "version", "controlContract", "memoryMaxBytes", "swapMaxBytes", "slots", "hostMemoryBudgetBytes", "loaderHeadroomBytes" };
        const double values[] = { 1, CF_ENGINE_CONTROL_CONTRACT, (double)work->resources.memory_max, 0, work->resources.slots,
          (double)work->resources.host_memory_budget, (double)work->resources.loader_headroom };
        for (size_t i = 0; i < sizeof(values) / sizeof(values[0]); i++)
            if (napi_create_double(env, values[i], &value) != napi_ok || napi_set_named_property(env, policy, names[i], value) != napi_ok) goto fail;
        if (napi_get_boolean(env, 1, &value) != napi_ok || napi_set_named_property(env, policy, "oomGroup", value) != napi_ok ||
            napi_create_string_utf8(env, "cgroup-v2", NAPI_AUTO_LENGTH, &value) != napi_ok || napi_set_named_property(env, policy, "mechanism", value) != napi_ok ||
            napi_create_string_utf8(env, work->resources.policy_sha256, 64, &value) != napi_ok ||
            napi_set_named_property(env, readiness, "policySha256", value) != napi_ok ||
            napi_create_uint32(env, work->resources.slots, &value) != napi_ok || napi_set_named_property(env, readiness, "slots", value) != napi_ok ||
            napi_get_boolean(env, 1, &value) != napi_ok || napi_set_named_property(env, readiness, "memoryEnforced", value) != napi_ok ||
            napi_set_named_property(env, result, "policy", policy) != napi_ok || napi_set_named_property(env, result, "readiness", readiness) != napi_ok) goto fail;
        goto resolve;
    }
    const char *names[] = {"id", "pid", work->response[0] ? "status" : "fd"};
    const uint32_t values[] = {work->response[1], work->response[2], work->response[0] ? work->response[0] : (uint32_t)work->received};
    for (int i = 0; i < (
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
        work->op == CF_ENGINE_STAGING_SPAWN ||
#endif
        work->op == CF_ENGINE_SPAWN ? 3 : 2); i++)
        if (napi_create_uint32(env, values[i], &value) != napi_ok || napi_set_named_property(env, result, names[i], value) != napi_ok) goto fail;
resolve:
    if (napi_resolve_deferred(env, work->deferred, result) != napi_ok) goto fail;
    work->received = -1;
    goto done;
fail:
    unwatch_id(env, work->observation);
    if (work->received >= 0) close(work->received);
    if (napi_create_string_utf8(env, "Engine channel refused", NAPI_AUTO_LENGTH, &value) == napi_ok &&
        napi_create_error(env, NULL, value, &result) == napi_ok) (void)napi_reject_deferred(env, work->deferred, result);
done:
    (void)napi_delete_async_work(env, work->work);
    free(work);
}

static napi_value start_exchange(napi_env env, uint32_t fd, uint32_t op, uint32_t id, uint64_t observation) {
    napi_value result, name;
    struct exchange_work *work = calloc(1, sizeof(*work));
    if (!work) return refused(env);
    work->fd = fcntl((int)fd, F_DUPFD_CLOEXEC, 3);
    work->received = -1;
    work->op = op; work->id = id; work->observation = observation;
    if (work->fd < 0 || napi_create_promise(env, &work->deferred, &result) != napi_ok ||
        napi_create_string_utf8(env, "engine_control", NAPI_AUTO_LENGTH, &name) != napi_ok ||
        napi_create_async_work(env, NULL, name, execute_exchange, complete_exchange, work, &work->work) != napi_ok) goto fail;
    if (napi_queue_async_work(env, work->work) != napi_ok) {
        (void)napi_delete_async_work(env, work->work);
        goto fail;
    }
    return result;
fail:
    if (work->fd >= 0) close(work->fd);
    free(work);
    return refused(env);
}

static napi_value exchange(napi_env env, napi_callback_info info) {
    size_t count = 3;
    napi_value args[3];
    uint32_t fd, op, id;
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 3 ||
        !integer(env, args[0], &fd) || fd < 3 || !integer(env, args[1], &op) || !integer(env, args[2], &id) ||
        (op != CF_ENGINE_SPAWN && op != CF_ENGINE_KILL) || (op == CF_ENGINE_SPAWN && id != 0) || (op == CF_ENGINE_KILL && id == 0)) return refused(env);
    return start_exchange(env, fd, op, id, 0);
}
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
static napi_value staging_readiness(napi_env env, napi_callback_info info) {
    size_t count = 1; napi_value args[1]; uint32_t fd;
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 1 || !integer(env, args[0], &fd) || fd < 3) return refused(env);
    return start_exchange(env, fd, CF_ENGINE_RESOURCES, 0, 0);
}
static napi_value staging_snapshot(napi_env env, napi_callback_info info) {
    size_t count = 2;
    napi_value args[2]; uint32_t fd, slot;
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 2 ||
        !integer(env, args[0], &fd) || fd < 3 || !integer(env, args[1], &slot) || slot >= 32) return refused(env);
    return start_exchange(env, fd, CF_ENGINE_STAGING_SNAPSHOT, slot + 1, 0);
}
static napi_value staging_spawn(napi_env env, napi_callback_info info) {
    size_t count = 1;
    napi_value args[1]; uint32_t fd;
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 1 || !integer(env, args[0], &fd) || fd < 3) return refused(env);
    return start_exchange(env, fd, CF_ENGINE_STAGING_SPAWN, 0, 0);
}
#endif
static napi_value resource_readiness(napi_env env, napi_callback_info info) {
    size_t count = 2;
    napi_value args[2];
    napi_valuetype type;
    uint32_t fd;
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 2 || !integer(env, args[0], &fd) || fd < 3 ||
        napi_typeof(env, args[1], &type) != napi_ok || type != napi_function) return refused(env);
    uint64_t observation = watch_control(env, (int)fd, args[1]);
    if (!observation) return refused(env);
    napi_value result = start_exchange(env, fd, CF_ENGINE_RESOURCES, 0, observation);
    if (!result) unwatch_id(env, observation);
    return result;
}

static napi_value memfd(napi_env env, napi_callback_info info) {
    size_t count = 1, length;
    napi_value args[1], result;
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 1 ||
        napi_get_value_string_utf8(env, args[0], NULL, 0, &length) != napi_ok || !length || length > CF_ENGINE_MEMORY_FILE_LIMIT) return refused(env);
    char *code = malloc(length + 1);
    if (!code) return refused(env);
    int fd = -1;
    size_t written;
    if (napi_get_value_string_utf8(env, args[0], code, length + 1, &written) != napi_ok || written != length) goto fail;
    fd = (int)syscall(SYS_memfd_create, "engine", MFD_CLOEXEC | MFD_ALLOW_SEALING);
    if (fd < 0) goto fail;
    size_t offset = 0;
    while (offset < length) {
        ssize_t size = write(fd, code + offset, length - offset);
        if (size < 0 && errno == EINTR) continue;
        if (size <= 0) goto fail;
        offset += (size_t)size;
    }
    if (lseek(fd, 0, SEEK_SET) != 0 || fcntl(fd, F_ADD_SEALS, F_SEAL_SEAL | F_SEAL_SHRINK | F_SEAL_GROW | F_SEAL_WRITE) != 0 ||
        napi_create_int32(env, fd, &result) != napi_ok) goto fail;
    explicit_bzero(code, length);
    free(code);
    return result;
fail:
    explicit_bzero(code, length);
    free(code);
    if (fd >= 0) close(fd);
    return refused(env);
}

static napi_value harden(napi_env env, napi_callback_info info) {
    (void)info;
    uv_loop_t *loop;
    if (uv_version() != UV_VERSION_HEX || uv_loop_size() != sizeof(uv_loop_t) ||
        napi_get_uv_event_loop(env, &loop) != napi_ok) return refused(env);
    // With no /dev/null path, libuv's stream reserve falls back to opening the root.
    // Listening sockets are forbidden in an engine, so release only libuv's owned
    // emergency accept handle before accepting engine code.
    int reserve = loop->emfile_fd;
    loop->emfile_fd = -1;
    if (reserve >= 0 && close(reserve) != 0) return refused(env);
    if (cf_engine_finish_runtime() != 0) return refused(env);
    napi_value result;
    if (napi_get_undefined(env, &result) != napi_ok) return refused(env);
    return result;
}

static napi_value initialize(napi_env env, napi_value exports) {
    struct channel_state *state = calloc(1, sizeof(*state));
    if (!state) return refused(env);
    state->env = env;
    if (napi_set_instance_data(env, state, NULL, NULL) != napi_ok || napi_add_env_cleanup_hook(env, dispose_channel_state, state) != napi_ok) { free(state); return refused(env); }
    const napi_property_descriptor properties[] = {
#ifdef CF_STAGING_NATIVE_ACCEPTANCE
        {"stagingReadiness", NULL, staging_readiness, NULL, NULL, NULL, napi_default, NULL},
        {"stagingSpawn", NULL, staging_spawn, NULL, NULL, NULL, napi_default, NULL},
        {"stagingSnapshot", NULL, staging_snapshot, NULL, NULL, NULL, napi_default, NULL},
        {"stagingPressure", NULL, staging_pressure, NULL, NULL, NULL, napi_default, NULL},
        {"stagingInspect", NULL, staging_inspect, NULL, NULL, NULL, napi_default, NULL},
        {"stagingCanary", NULL, canary, NULL, NULL, NULL, napi_default, NULL},
        {"stagingPeer", NULL, read_peer, NULL, NULL, NULL, napi_default, NULL},
        {"stagingStdio", NULL, stdio_flags, NULL, NULL, NULL, napi_default, NULL},
        {"stagingLandlock", NULL, landlock_abi, NULL, NULL, NULL, napi_default, NULL},
#endif
        {"readiness", NULL, resource_readiness, NULL, NULL, NULL, napi_default, NULL},
        {"exchange", NULL, exchange, NULL, NULL, NULL, napi_default, NULL},
        {"prepareControl", NULL, prepare_control, NULL, NULL, NULL, napi_default, NULL},
        {"memfd", NULL, memfd, NULL, NULL, NULL, napi_default, NULL},
        {"harden", NULL, harden, NULL, NULL, NULL, napi_default, NULL},
        {"close", NULL, close_channel, NULL, NULL, NULL, napi_default, NULL},
    };
    if (napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties) != napi_ok) return refused(env);
    return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, initialize)

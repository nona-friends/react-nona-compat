// One request per process. Only the bundled function and a JSON argument enter
// the runtime. No quickjs-libc, module loader, host functions or event sources.
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/prctl.h>
#include <time.h>
#include <unistd.h>
#include "quickjs.h"
#include "bootstrap.h"

#define MAX_WIRE (4u * 1024 * 1024)
static char wire[MAX_WIRE + 1];

static int expired(JSRuntime *rt, void *opaque) {
    (void)rt;
    const struct timespec *deadline = opaque;
    struct timespec now;
    return clock_gettime(CLOCK_MONOTONIC, &now) != 0 ||
           now.tv_sec > deadline->tv_sec ||
           (now.tv_sec == deadline->tv_sec && now.tv_nsec >= deadline->tv_nsec);
}

static size_t run(JSContext *ctx, JSRuntime *rt, struct timespec *deadline, size_t input_size) {
    JSValue fn = JS_UNDEFINED, promise = JS_UNDEFINED, result = JS_UNDEFINED;
    JSValue checked = JS_UNDEFINED;
    const char *output = NULL;
    size_t size = 0, accepted = 0;
    JSValue arg = JS_ParseJSON(ctx, wire, input_size, "<request>");
    if (JS_IsException(arg)) goto done;
    fn = JS_Eval(ctx, bootstrap, sizeof(bootstrap) - 1, "<bootstrap>", JS_EVAL_TYPE_GLOBAL);
    if (JS_IsException(fn) || !JS_IsFunction(ctx, fn)) goto done;
    promise = JS_Call(ctx, fn, JS_UNDEFINED, 1, &arg);
    if (JS_IsException(promise)) goto done;

    // Check between jobs too. A self-rescheduling microtask can be shorter
    // than the interval between the interpreter's own interrupt checks.
    for (;;) {
        if (expired(rt, deadline)) goto done;
        int jobs = JS_ExecutePendingJob(rt, NULL);
        if (jobs < 0) goto done;
        if (jobs == 0) break;
    }
    if (JS_PromiseState(ctx, promise) != JS_PROMISE_FULFILLED) goto done;
    result = JS_PromiseResult(ctx, promise);
    if (!JS_IsString(result)) goto done;
    output = JS_ToCStringLen(ctx, &size, result);
    if (!output || !size || size > MAX_WIRE || memchr(output, 0, size)) goto done;
    checked = JS_ParseJSON(ctx, output, size, "<reply>");
    if (JS_IsException(checked) || expired(rt, deadline)) goto done;
    memcpy(wire, output, size);
    accepted = size;

done:
    JS_FreeValue(ctx, checked);
    if (output) JS_FreeCString(ctx, output);
    JS_FreeValue(ctx, result);
    JS_FreeValue(ctx, promise);
    JS_FreeValue(ctx, fn);
    JS_FreeValue(ctx, arg);
    return accepted;
}

int main(void) {
    sigset_t signals;
    sigemptyset(&signals);
    sigaddset(&signals, SIGALRM);
    if (signal(SIGALRM, SIG_DFL) == SIG_ERR || sigprocmask(SIG_UNBLOCK, &signals, NULL) ||
        prctl(PR_SET_DUMPABLE, 0L) || prctl(PR_SET_NO_NEW_PRIVS, 1L, 0L, 0L, 0L)) return 1;
    alarm(3);
    size_t size = fread(wire, 1, sizeof(wire), stdin);
    if (!size || size > MAX_WIRE || ferror(stdin) || !feof(stdin) || memchr(wire, 0, size)) return 1;
    wire[size] = 0;

    struct timespec deadline;
    if (clock_gettime(CLOCK_MONOTONIC, &deadline)) return 1;
    deadline.tv_sec++;
    JSRuntime *rt = JS_NewRuntime();
    if (!rt) return 1;
    JS_SetMemoryLimit(rt, 64u * 1024 * 1024);
    JS_SetMaxStackSize(rt, 512u * 1024);
    JS_SetCanBlock(rt, 0);
    JS_SetInterruptHandler(rt, expired, &deadline);
    JSContext *ctx = JS_NewContext(rt);
    size_t length = ctx ? run(ctx, rt, &deadline, size) : 0;
    if (ctx) JS_FreeContext(ctx);
    JS_FreeRuntime(rt);
    if (!length || fwrite(wire, 1, length, stdout) != length || fflush(stdout)) return 1;
    return 0;
}

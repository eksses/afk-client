// JNI glue between the app and the Node runtime.
//
// This is deliberately tiny: `libnode.so` from nodejs-mobile exposes plain
// `node::Start`, so a native app needs no React Native bridge, no JS bundle and
// no Metro. Roughly 70 lines instead of a 190 MB dependency tree.
//
// The message channel is the same `rn_bridge` C library nodejs-mobile uses
// internally (MIT, vendored in scripts/vendor), so the JS side calls the
// familiar `nodejs.channel` API.
//
// Anything that calls back into Java is synchronised on the calling thread,
// because these calls come from the Node thread, not the UI thread.

#include <jni.h>
#include <pthread.h>
#include <unistd.h>
#include <cstdlib>
#include <cstring>
#include <string>
#include <android/log.h>

#include "node.h"
#include "rn-bridge.h"

#define LOG_TAG "AFKNode"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

namespace {

/** The class whose static `onNodeMessage` receives every event from JS. */
const char *kBridgeClass = "app/afkstudio/android/node/NodeRuntime";

/** Serialises calls from the Node thread into the JVM. */
pthread_mutex_t g_env_lock = PTHREAD_MUTEX_INITIALIZER;
JavaVM *g_vm = nullptr;

struct Env {
    JNIEnv *env;
    bool attached;
};

Env acquire() {
    Env result{nullptr, false};
    if (g_vm == nullptr) return result;
    const jint status = g_vm->GetEnv(reinterpret_cast<void **>(&result.env), JNI_VERSION_1_6);
    if (status == JNI_OK) return result;
    if (g_vm->AttachCurrentThread(&result.env, nullptr) == JNI_OK) {
        result.attached = true;
    }
    return result;
}

void release(const Env &env) {
    if (env.attached) g_vm->DetachCurrentThread();
}

/** Called by JS with `post('engine', line)`; forwards to Java. */
void onMessageFromNode(const char *channel, const char *message) {
    if (g_vm == nullptr || message == nullptr) return;
    pthread_mutex_lock(&g_env_lock);
    Env env = acquire();
    if (env.env != nullptr) {
        jclass cls = env.env->FindClass(kBridgeClass);
        if (cls != nullptr) {
            jmethodID method = env.env->GetStaticMethodID(
                cls, "onNodeMessage", "(Ljava/lang/String;Ljava/lang/String;)V");
            if (method != nullptr) {
                jstring jChannel = env.env->NewStringUTF(channel == nullptr ? "" : channel);
                jstring jMessage = env.env->NewStringUTF(message);
                env.env->CallStaticVoidMethod(cls, method, jChannel, jMessage);
                env.env->DeleteLocalRef(jChannel);
                env.env->DeleteLocalRef(jMessage);
            }
            env.env->DeleteLocalRef(cls);
        }
        // A pending exception on the Node thread would abort the runtime.
        if (env.env->ExceptionCheck()) env.env->ExceptionClear();
    }
    release(env);
    pthread_mutex_unlock(&g_env_lock);
}

void *nodeThreadMain(void *raw) {
    // libuv wants every argument in one contiguous block.
    char *block = static_cast<char *>(raw);
    int argc = *reinterpret_cast<int *>(block);
    char **argv = reinterpret_cast<char **>(block + sizeof(int));

    rn_register_bridge_cb(&onMessageFromNode);
    LOGI("Node starting with %d arguments", argc);
    const int code = node::Start(argc, argv);
    LOGE("Node stopped with code %d", code);
    return nullptr;
}

/** Forwards stdout/stderr to logcat, so `adb logcat` shows engine logs. */
void *pipeReader(void *raw) {
    const int fd = *static_cast<int *>(raw);
    char buffer[2048];
    ssize_t count;
    while ((count = read(fd, buffer, sizeof(buffer) - 1)) > 0) {
        if (buffer[count - 1] == '\n') --count;
        buffer[count] = 0;
        __android_log_write(ANDROID_LOG_INFO, "AFKNodeIO", buffer);
    }
    return nullptr;
}

void redirectStdioToLogcat() {
    static bool done = false;
    if (done) return;
    done = true;
    setvbuf(stdout, nullptr, _IONBF, 0);
    setvbuf(stderr, nullptr, _IONBF, 0);
    int out[2];
    int err[2];
    if (pipe(out) != 0 || pipe(err) != 0) return;
    dup2(out[1], STDOUT_FILENO);
    dup2(err[1], STDERR_FILENO);
    static int outRead, errRead;
    outRead = out[0];
    errRead = err[0];
    pthread_t t1, t2;
    if (pthread_create(&t1, nullptr, pipeReader, &outRead) == 0) pthread_detach(t1);
    if (pthread_create(&t2, nullptr, pipeReader, &errRead) == 0) pthread_detach(t2);
}

}  // namespace

extern "C" JNIEXPORT jint JNICALL
Java_app_afkstudio_android_node_NodeRuntime_nativeStart(
        JNIEnv *env, jobject /* this */, jobjectArray arguments, jstring modulesPath,
        jstring homeDir, jstring dataDir, jboolean logToLogcat) {
    env->GetJavaVM(&g_vm);

    const char *path = env->GetStringUTFChars(modulesPath, nullptr);
    setenv("NODE_PATH", path, 1);
    env->ReleaseStringUTFChars(modulesPath, path);

    // The engine's durable store has an explicit app-private location. HOME
    // and TMPDIR remain the app files directory; this avoids accidentally
    // storing bots in an external folder or depending on runtime defaults.
    const char *home = env->GetStringUTFChars(homeDir, nullptr);
    setenv("HOME", home, 1);
    setenv("TMPDIR", home, 1);
    env->ReleaseStringUTFChars(homeDir, home);

    const char *storage = env->GetStringUTFChars(dataDir, nullptr);
    setenv("AFK_DATA_DIR", storage, 1);
    env->ReleaseStringUTFChars(dataDir, storage);

    const jsize count = env->GetArrayLength(arguments);
    size_t bytes = sizeof(int) + sizeof(char *) * (count + 1);
    for (jsize i = 0; i < count; ++i) {
        jstring arg = static_cast<jstring>(env->GetObjectArrayElement(arguments, i));
        const char *text = env->GetStringUTFChars(arg, nullptr);
        bytes += strlen(text) + 1;
        env->ReleaseStringUTFChars(arg, text);
        env->DeleteLocalRef(arg);
    }

    char *block = static_cast<char *>(calloc(bytes, 1));
    if (block == nullptr) return -1;
    *reinterpret_cast<int *>(block) = count;
    char **argv = reinterpret_cast<char **>(block + sizeof(int));
    char *cursor = block + sizeof(int) + sizeof(char *) * (count + 1);
    for (jsize i = 0; i < count; ++i) {
        jstring arg = static_cast<jstring>(env->GetObjectArrayElement(arguments, i));
        const char *text = env->GetStringUTFChars(arg, nullptr);
        const size_t length = strlen(text);
        memcpy(cursor, text, length);
        argv[i] = cursor;
        cursor += length + 1;
        env->ReleaseStringUTFChars(arg, text);
        env->DeleteLocalRef(arg);
    }
    argv[count] = nullptr;

    if (logToLogcat) redirectStdioToLogcat();

    pthread_t thread;
    if (pthread_create(&thread, nullptr, nodeThreadMain, block) != 0) {
        free(block);
        return -1;
    }
    pthread_detach(thread);
    return 0;
}

extern "C" JNIEXPORT void JNICALL
Java_app_afkstudio_android_node_NodeRuntime_nativePost(
        JNIEnv *env, jobject /* this */, jstring channel, jstring message) {
    const char *name = env->GetStringUTFChars(channel, nullptr);
    const char *text = env->GetStringUTFChars(message, nullptr);
    rn_bridge_notify(name, text);
    env->ReleaseStringUTFChars(channel, name);
    env->ReleaseStringUTFChars(message, text);
}

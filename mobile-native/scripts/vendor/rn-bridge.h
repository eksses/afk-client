// nodejs-mobile's message channel (MIT). Vendored from
// nodejs-mobile-react-native@18.20.4 android/src/main/cpp/rn-bridge.h
#ifndef RN_BRIDGE_H
#define RN_BRIDGE_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef void (*rn_bridge_cb)(const char *channel_name, const char *msg);

void rn_register_bridge_cb(rn_bridge_cb callback);
void rn_register_node_data_dir_path(const char *path);
void rn_bridge_notify(const char *channel_name, const char *msg);

#ifdef __cplusplus
}
#endif

#endif

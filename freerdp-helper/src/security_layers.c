#include "security_layers.h"

SecurityLayers security_layers_for(bool enable_nla) {
    const SecurityLayers layers = { .nla = enable_nla, .tls = true, .rdp = false };
    return layers;
}
